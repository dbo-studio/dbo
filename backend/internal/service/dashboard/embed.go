package serviceDashboard

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	serviceQuestion "github.com/dbo-studio/dbo/internal/service/question"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"strings"
	"time"
)

// Bind the locked values to the exact saved reports and mappings. A stale link must never
// silently run with a removed filter or a new target.
func scopeDigest(board *model.Dashboard) string {
	type source struct {
		Card, Report, Connection uint
		SQL, Database, Schema    string
	}

	var sources []source

	for _, card := range board.Cards {
		if card.QuestionID != 0 {
			q := card.Question
			sources = append(sources, source{card.ID, card.QuestionID, q.ConnectionID, q.SQL, q.Database, q.Schema})
		}
	}

	payload, _ := json.Marshal([]any{board.Filters, sources})
	checksum := sha256.Sum256(payload)

	return base64.RawURLEncoding.EncodeToString(checksum[:])
}

type embedClaims struct {
	Scope  string            `json:"scope"`
	Board  uint              `json:"board"`
	Expiry int64             `json:"exp"`
	Nonce  string            `json:"jti"`
	Locked map[string]string `json:"locked"`
}

func embedKey(key []byte) []byte {
	if len(key) < 32 {
		return nil
	}

	mac := hmac.New(sha256.New, key)
	mac.Write([]byte("dashboard-embed-v1"))

	return mac.Sum(nil)
}

func (s *IShareServiceImpl) signature(data string) []byte {
	mac := hmac.New(sha256.New, s.signingKey)
	mac.Write([]byte(data))

	return mac.Sum(nil)
}

// Only tokens minted here can resolve to a saved, revocable share. The token hash also binds the exact claims.
func (s *IShareServiceImpl) signEmbed(board *model.Dashboard, req *dto.DashboardShareCreateRequest, nonce string) (string, error) {
	invalid := errors.New("embed requires an expiry, a server key and valid dashboard filters")
	if len(s.signingKey) == 0 || req.ExpiresAt == nil || len(req.Locked) > maxViewerParams {
		return "", invalid
	}

	allowed := map[string]bool{}
	for _, filter := range sharedFilters(board, nil) {
		allowed[filter.Name] = true
	}

	for k, v := range req.Locked {
		if !allowed[k] || v == "" || len(v) > maxViewerParamLength {
			return "", invalid
		}
	}

	payload, err := json.Marshal(embedClaims{Scope: scopeDigest(board), Board: board.ID, Expiry: req.ExpiresAt.Unix(), Nonce: nonce, Locked: req.Locked})
	if err != nil {
		return "", err
	}

	encode := base64.RawURLEncoding.EncodeToString
	data := encode([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + encode(payload)

	return data + "." + encode(s.signature(data)), nil
}

func (s *IShareServiceImpl) verifyEmbed(token string) (embedClaims, bool) {
	var claims embedClaims

	parts := strings.Split(token, ".")
	if len(parts) != 3 || len(s.signingKey) == 0 {
		return claims, false
	}

	decode := base64.RawURLEncoding.DecodeString

	sig, err := decode(parts[2])
	if err != nil || !hmac.Equal(sig, s.signature(parts[0]+"."+parts[1])) {
		return claims, false
	}

	payload, err := decode(parts[1])

	return claims, err == nil && json.Unmarshal(payload, &claims) == nil && claims.Expiry > time.Now().Unix()
}

// Resolve both the source and identifier from the saved declaration. Visitors supply only a filter name.
func fieldSource(board *model.Dashboard, name string) *dto.QuestionFieldValuesRequest {
	for _, card := range board.Cards {
		q := card.Question
		for _, decl := range serviceQuestion.Declared(q.SQL) {
			if decl.Type != "field" || decl.Field == "" {
				continue
			}

			if board.Filters == nil && name == decl.Name {
				return fieldRequest(q, decl.Field)
			}

			for _, f := range currentFilters(board) {
				if f.Name != name || f.Type != "field" {
					continue
				}

				for _, t := range f.Targets {
					if t.CardID == card.ID && t.Param == decl.Name {
						return fieldRequest(q, decl.Field)
					}
				}
			}
		}
	}

	return nil
}

func fieldRequest(q model.Question, field string) *dto.QuestionFieldValuesRequest {
	req := &dto.QuestionFieldValuesRequest{ConnectionID: int32(q.ConnectionID), Field: field}
	if q.Database != "" {
		req.Database = &q.Database
	}

	if q.Schema != "" {
		req.Schema = &q.Schema
	}

	return req
}

func (s *IShareServiceImpl) Values(ctx context.Context, token, password, name, ip string) ([]string, error) {
	share, err := s.authorize(ctx, token, password, ip)
	if err != nil {
		return nil, err
	}

	denied := apperror.NotFound(errShareNotFound)
	if !share.AllowFilters || !share.AllowValues || strings.Contains(token, ".") {
		return nil, denied
	}

	owner := helper.CtxWithOwnerID(ctx, share.OwnerID)

	board, err := s.dashboardRepo.Find(owner, share.DashboardID)
	if err != nil {
		return nil, denied
	}

	req := fieldSource(board, name)
	if req == nil {
		return nil, denied
	}

	raw, err := s.questionService.FieldValues(owner, req)
	if err != nil {
		return nil, denied
	}

	result, err := publicResult(raw)
	if err != nil {
		return nil, denied
	}

	values := []string{}

	for _, row := range result.Rows {
		if row["value"] != nil {
			values = append(values, cellText(row["value"]))
		}

		if len(values) >= 100 {
			break
		}
	}

	return values, nil
}
