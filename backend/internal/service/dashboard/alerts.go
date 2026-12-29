package serviceDashboard

import (
	"context"
	"errors"
	"fmt"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"strconv"
	"strings"
	"time"
)

var errSkipped = errors.New("condition not met or cooling down")

func (s *ISubscriptionServiceImpl) validateAlert(ctx context.Context, id uint, a *model.ReportAlert) error {
	if a == nil {
		return nil
	}

	board, err := s.dashboardRepo.Find(ctx, id)

	invalid := apperror.BadRequest(errors.New("select a report, condition and cooldown (1–10080 minutes)"))
	if err != nil || a.CardID == 0 || a.Cooldown < 1 || a.Cooldown > 10080 {
		return invalid
	}

	if a.Operator != "rows" && ((a.Operator != "gt" && a.Operator != "lt" && a.Operator != "gte" && a.Operator != "lte") || strings.TrimSpace(a.Column) == "") {
		return invalid
	}

	for _, c := range board.Cards {
		if c.ID == a.CardID && c.QuestionID != 0 {
			return nil
		}
	}

	return invalid
}

func matchesAlert(a *model.ReportAlert, c dto.PublicCardResponse) (bool, error) {
	if c.Result == nil {
		return false, errNothingToSend
	}

	rows := c.Result.Rows
	if a.Operator == "rows" || len(rows) == 0 {
		return len(rows) > 0, nil
	}

	value, err := strconv.ParseFloat(fmt.Sprint(rows[0][a.Column]), 64)
	if err != nil {
		return false, errors.New("alert needs a numeric value in the first row")
	}

	switch a.Operator {
	case "gt":
		return value > a.Threshold, nil
	case "lt":
		return value < a.Threshold, nil
	case "gte":
		return value >= a.Threshold, nil
	case "lte":
		return value <= a.Threshold, nil
	default:
		return false, errors.New("unknown alert comparison")
	}
}

// Evaluate only the selected report so alerts never deliver the other cards.
func (s *ISubscriptionServiceImpl) alertCards(ctx context.Context, b *model.Dashboard, sub *model.DashboardSubscription, now time.Time) ([]dto.PublicCardResponse, error) {
	a := sub.Alert
	if sub.LastFiredAt != nil && now.Before(sub.LastFiredAt.Add(time.Duration(a.Cooldown)*time.Minute)) {
		return nil, errSkipped
	}

	for _, c := range b.Cards {
		if c.ID != a.CardID || c.QuestionID == 0 {
			continue
		}

		source := *b
		source.Cards = []model.DashboardCard{c}
		cards := runCards(ctx, s.questionService, s.logger, "report alert", &source, nil)

		matched, err := matchesAlert(a, cards[0])
		if err != nil {
			return nil, err
		}

		if !matched {
			// The report ran, so earlier failures are no longer "in a row".
			sub.ConsecutiveFailures = 0

			return nil, errSkipped
		}

		return cards, nil
	}

	return nil, errors.New("alert report was removed")
}
