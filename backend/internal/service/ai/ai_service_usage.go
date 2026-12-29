package serviceAi

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	aiProvider "github.com/dbo-studio/dbo/internal/service/ai/provider"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"github.com/samber/lo"
)

const maxRecentUsageItems = 12

func (s *AiServiceImpl) Usage(ctx context.Context, days int) (*dto.AiUsageResponse, error) {
	if err := helper.RequirePermission(ctx, permission.AiUse); err != nil {
		return nil, err
	}

	switch days {
	case 7, 30, 90:
	default:
		days = 7
	}

	now := time.Now().UTC()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	windowStart := today.AddDate(0, 0, -(days - 1))
	prevWindowStart := windowStart.AddDate(0, 0, -days)

	events, err := s.aiUsageRepo.ListSince(ctx, prevWindowStart)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	dailyMap := make(map[string]*dto.AiUsageDailyPoint, days)
	daily := make([]dto.AiUsageDailyPoint, days)

	for i := range days {
		dayKey := windowStart.AddDate(0, 0, i).Format("2006-01-02")
		daily[i] = dto.AiUsageDailyPoint{Date: dayKey}
		dailyMap[dayKey] = &daily[i]
	}

	var (
		summary    dto.AiUsageSummary
		prevTokens int64
		byProvider = make(map[string]*dto.AiUsageBreakdownItem)
		byModel    = make(map[string]*dto.AiUsageBreakdownItem)
		byEffort   = make(map[string]*dto.AiUsageEffortItem)
		recent     = make([]dto.AiUsageRecentItem, 0, maxRecentUsageItems)
	)

	for _, ev := range events {
		if ev.CreatedAt.Before(windowStart) {
			prevTokens += ev.TotalTokens
			continue
		}

		summary.TotalTokens += ev.TotalTokens
		summary.InputTokens += ev.InputTokens
		summary.OutputTokens += ev.OutputTokens
		summary.CachedTokens += ev.CachedTokens
		summary.ReasoningTokens += ev.ReasoningTokens
		summary.Requests++
		summary.EstimatedCostUSD += ev.CostUSD

		if ev.Estimated {
			summary.HasEstimated = true
		}

		dayKey := ev.CreatedAt.UTC().Format("2006-01-02")
		if pt, ok := dailyMap[dayKey]; ok {
			pt.InputTokens += ev.InputTokens
			pt.OutputTokens += ev.OutputTokens
			pt.CachedTokens += ev.CachedTokens
			pt.ReasoningTokens += ev.ReasoningTokens
			pt.TotalTokens += ev.TotalTokens
			pt.Requests++
			pt.CostUSD += ev.CostUSD
		}

		provKey := ev.ProviderType

		provItem := byProvider[provKey]
		if provItem == nil {
			provItem = &dto.AiUsageBreakdownItem{
				Key:          provKey,
				ProviderType: provKey,
			}
			byProvider[provKey] = provItem
		}

		addBreakdown(provItem, ev)

		modelLabel := ev.Model
		if modelLabel == "" {
			modelLabel = "default"
		}

		modelKey := provKey + "::" + modelLabel

		modelItem := byModel[modelKey]
		if modelItem == nil {
			modelItem = &dto.AiUsageBreakdownItem{
				Key:          modelLabel,
				ProviderType: provKey,
			}
			byModel[modelKey] = modelItem
		}

		addBreakdown(modelItem, ev)

		effKey := ev.Effort
		if effKey == "" {
			effKey = "default"
		}

		effItem := byEffort[effKey]
		if effItem == nil {
			effItem = &dto.AiUsageEffortItem{Effort: effKey}
			byEffort[effKey] = effItem
		}

		effItem.Requests++
		effItem.TotalTokens += ev.TotalTokens
		effItem.ReasoningTokens += ev.ReasoningTokens

		if len(recent) < maxRecentUsageItems {
			recent = append(recent, dto.AiUsageRecentItem{
				ID:              ev.ID,
				ProviderType:    provKey,
				Model:           modelLabel,
				Effort:          ev.Effort,
				Kind:            string(ev.Kind),
				InputTokens:     ev.InputTokens,
				OutputTokens:    ev.OutputTokens,
				CachedTokens:    ev.CachedTokens,
				ReasoningTokens: ev.ReasoningTokens,
				TotalTokens:     ev.TotalTokens,
				CostUSD:         roundUSD(ev.CostUSD),
				DurationMs:      ev.DurationMs,
				Estimated:       ev.Estimated,
				CreatedAt:       ev.CreatedAt.UTC().Format(time.RFC3339),
			})
		}
	}

	if summary.Requests > 0 {
		summary.AvgTokensPerRequest = summary.TotalTokens / summary.Requests
	}

	if summary.InputTokens > 0 {
		summary.CacheHitRate = min(100, math.Round((float64(summary.CachedTokens)/float64(summary.InputTokens))*1000)/10)
	}

	if prevTokens > 0 {
		delta := (float64(summary.TotalTokens-prevTokens) / float64(prevTokens)) * 100
		rounded := math.Round(delta*10) / 10
		summary.DeltaPercent = &rounded
	}

	for i := range daily {
		daily[i].CostUSD = roundUSD(daily[i].CostUSD)
		if daily[i].TotalTokens > summary.PeakDayTokens {
			summary.PeakDayTokens = daily[i].TotalTokens
			summary.PeakDay = daily[i].Date
		}
	}

	summary.EstimatedCostUSD = roundUSD(summary.EstimatedCostUSD)

	return &dto.AiUsageResponse{
		Days:       days,
		Summary:    summary,
		Daily:      daily,
		ByProvider: finalizeBreakdown(byProvider, summary.TotalTokens),
		ByModel:    finalizeBreakdown(byModel, summary.TotalTokens),
		ByEffort:   finalizeEfforts(byEffort),
		Recent:     recent,
	}, nil
}

func (s *AiServiceImpl) ClearUsage(ctx context.Context) error {
	if err := helper.RequirePermission(ctx, permission.AiUse); err != nil {
		return err
	}

	if err := s.aiUsageRepo.Clear(ctx); err != nil {
		return apperror.InternalServerError(err)
	}

	return nil
}

func (s *AiServiceImpl) recordUsage(
	ctx context.Context,
	providerType model.AIProviderType,
	modelName string,
	effort string,
	kind model.AiUsageKind,
	usage aiProvider.TokenUsage,
	duration time.Duration,
) {
	if s.aiUsageRepo == nil {
		return
	}

	total := usage.TotalTokens
	if total == 0 {
		total = usage.InputTokens + usage.OutputTokens
	}

	if total <= 0 {
		return
	}

	cost := usage.CostUSD
	if cost <= 0 {
		cost = estimateCostUSD(providerType, modelName, usage)
	}

	event := &model.AiUsageEvent{
		ProviderType:    string(providerType),
		Model:           modelName,
		Effort:          effort,
		Kind:            kind,
		InputTokens:     usage.InputTokens,
		OutputTokens:    usage.OutputTokens,
		CachedTokens:    usage.CachedTokens,
		ReasoningTokens: usage.ReasoningTokens,
		TotalTokens:     total,
		CostUSD:         cost,
		DurationMs:      duration.Milliseconds(),
		Estimated:       usage.Estimated,
	}

	if err := s.aiUsageRepo.Record(context.WithoutCancel(ctx), event); err != nil {
		s.logger.Error(fmt.Sprintf("Failed to record AI usage: %v", err))
	}
}

func addBreakdown(item *dto.AiUsageBreakdownItem, ev model.AiUsageEvent) {
	item.InputTokens += ev.InputTokens
	item.OutputTokens += ev.OutputTokens
	item.CachedTokens += ev.CachedTokens
	item.ReasoningTokens += ev.ReasoningTokens
	item.TotalTokens += ev.TotalTokens
	item.Requests++
	item.CostUSD += ev.CostUSD
}

func finalizeBreakdown(m map[string]*dto.AiUsageBreakdownItem, total int64) []dto.AiUsageBreakdownItem {
	out := make([]dto.AiUsageBreakdownItem, 0, len(m))
	for _, item := range m {
		item.CostUSD = roundUSD(item.CostUSD)
		if total > 0 {
			item.SharePercent = math.Round((float64(item.TotalTokens)/float64(total))*1000) / 10
		}

		out = append(out, *item)
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].TotalTokens != out[j].TotalTokens {
			return out[i].TotalTokens > out[j].TotalTokens
		}

		if out[i].Key != out[j].Key {
			return out[i].Key < out[j].Key
		}

		return out[i].ProviderType < out[j].ProviderType
	})

	return out
}

func finalizeEfforts(m map[string]*dto.AiUsageEffortItem) []dto.AiUsageEffortItem {
	order := map[string]int{"default": 0, "low": 1, "medium": 2, "high": 3, "xhigh": 4}
	out := make([]dto.AiUsageEffortItem, 0, len(m))

	for _, item := range m {
		if item.Requests > 0 {
			item.AvgTokensPerRequest = item.TotalTokens / item.Requests
		}

		out = append(out, *item)
	}

	sort.Slice(out, func(i, j int) bool {
		oi, okI := order[out[i].Effort]
		oj, okJ := order[out[j].Effort]

		if okI && okJ && oi != oj {
			return oi < oj
		}

		return out[i].Effort < out[j].Effort
	})

	return out
}

func roundUSD(v float64) float64 {
	return math.Round(v*10000) / 10000
}

// modelRates are approximate public prices in USD per 1M tokens. The first name whose words are all in
// the model wins, so a version comes before its family; a bare family name is its newest version.
var modelRates = []struct {
	names           []string
	in, cached, out float64
}{
	{[]string{"opus-5-5", "opus-5-6"}, 4, 0.20, 20},
	{[]string{"opus-5", "opus-4"}, 5, 0.50, 25},
	{[]string{"opus"}, 4, 0.20, 20},
	{[]string{"sonnet-5-5", "sonnet-5-6"}, 2, 0.10, 10},
	{[]string{"sonnet-5"}, 2, 0.20, 10},
	{[]string{"sonnet-4"}, 3, 0.30, 15},
	{[]string{"sonnet"}, 2, 0.10, 10},
	{[]string{"fable-5-2"}, 8, 0.20, 40},
	{[]string{"fable-5"}, 10, 1, 50},
	{[]string{"fable"}, 8, 0.20, 40},
	{[]string{"haiku-4"}, 1, 0.10, 5},
	{[]string{"haiku"}, 0.10, 0.01, 0.50},
	{[]string{"gpt-5 mini"}, 0.25, 0.0625, 2},
	{[]string{"gpt-5"}, 1.25, 0.3125, 10},
	{[]string{"gpt-4o-mini", "o4-mini", "o3-mini"}, 0.15, 0.0375, 0.60},
	{[]string{"gpt-4", "o3", "o1"}, 2.5, 0.625, 10},
	{[]string{"gemini flash"}, 0.15, 0.0375, 0.60},
	{[]string{"gemini"}, 1.25, 0.3125, 10},
	{[]string{"grok"}, 2, 0.50, 10},
}

// estimateCostUSD prices a request when its provider does not return the cost. Local Ollama models are always $0.
// shortcut: cache writes and long prompts are priced as normal input, split them when the numbers must match a bill.
func estimateCostUSD(providerType model.AIProviderType, modelName string, u aiProvider.TokenUsage) float64 {
	if providerType == model.AIProviderTypeOllama {
		return 0
	}

	name := strings.ReplaceAll(strings.ToLower(modelName), ".", "-")

	for _, rate := range modelRates {
		if !lo.SomeBy(rate.names, func(known string) bool {
			return lo.EveryBy(strings.Fields(known), func(part string) bool { return strings.Contains(name, part) })
		}) {
			continue
		}

		fresh := max(0, u.InputTokens-u.CachedTokens)

		return (float64(fresh)*rate.in + float64(u.CachedTokens)*rate.cached + float64(u.OutputTokens)*rate.out) / 1_000_000
	}

	return 0
}
