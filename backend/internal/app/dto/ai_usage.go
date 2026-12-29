package dto

type AiUsageResponse struct {
	Days       int                    `json:"days"`
	Summary    AiUsageSummary         `json:"summary"`
	Daily      []AiUsageDailyPoint    `json:"daily"`
	ByProvider []AiUsageBreakdownItem `json:"byProvider"`
	ByModel    []AiUsageBreakdownItem `json:"byModel"`
	ByEffort   []AiUsageEffortItem    `json:"byEffort"`
	Recent     []AiUsageRecentItem    `json:"recent"`
}

type AiUsageSummary struct {
	TotalTokens         int64    `json:"totalTokens"`
	InputTokens         int64    `json:"inputTokens"`
	OutputTokens        int64    `json:"outputTokens"`
	CachedTokens        int64    `json:"cachedTokens"`
	ReasoningTokens     int64    `json:"reasoningTokens"`
	Requests            int64    `json:"requests"`
	AvgTokensPerRequest int64    `json:"avgTokensPerRequest"`
	CacheHitRate        float64  `json:"cacheHitRate"`
	EstimatedCostUSD    float64  `json:"estimatedCostUsd"`
	PeakDay             string   `json:"peakDay"`
	PeakDayTokens       int64    `json:"peakDayTokens"`
	DeltaPercent        *float64 `json:"deltaPercent,omitempty"`
	HasEstimated        bool     `json:"hasEstimated"`
}

type AiUsageDailyPoint struct {
	Date            string  `json:"date"`
	InputTokens     int64   `json:"inputTokens"`
	OutputTokens    int64   `json:"outputTokens"`
	CachedTokens    int64   `json:"cachedTokens"`
	ReasoningTokens int64   `json:"reasoningTokens"`
	TotalTokens     int64   `json:"totalTokens"`
	Requests        int64   `json:"requests"`
	CostUSD         float64 `json:"costUsd"`
}

type AiUsageBreakdownItem struct {
	Key             string  `json:"key"`
	ProviderType    string  `json:"providerType,omitempty"`
	InputTokens     int64   `json:"inputTokens"`
	OutputTokens    int64   `json:"outputTokens"`
	CachedTokens    int64   `json:"cachedTokens"`
	ReasoningTokens int64   `json:"reasoningTokens"`
	TotalTokens     int64   `json:"totalTokens"`
	Requests        int64   `json:"requests"`
	CostUSD         float64 `json:"costUsd"`
	SharePercent    float64 `json:"sharePercent"`
}

type AiUsageEffortItem struct {
	Effort              string `json:"effort"`
	TotalTokens         int64  `json:"totalTokens"`
	ReasoningTokens     int64  `json:"reasoningTokens"`
	Requests            int64  `json:"requests"`
	AvgTokensPerRequest int64  `json:"avgTokensPerRequest"`
}

type AiUsageRecentItem struct {
	ID              uint    `json:"id"`
	ProviderType    string  `json:"providerType"`
	Model           string  `json:"model"`
	Effort          string  `json:"effort"`
	Kind            string  `json:"kind"`
	InputTokens     int64   `json:"inputTokens"`
	OutputTokens    int64   `json:"outputTokens"`
	CachedTokens    int64   `json:"cachedTokens"`
	ReasoningTokens int64   `json:"reasoningTokens"`
	TotalTokens     int64   `json:"totalTokens"`
	CostUSD         float64 `json:"costUsd"`
	DurationMs      int64   `json:"durationMs"`
	Estimated       bool    `json:"estimated"`
	CreatedAt       string  `json:"createdAt"`
}
