package databaseElasticsearch

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/samber/lo"
)

// awsSigner signs requests to Amazon OpenSearch Service (AWS Signature Version 4).
type awsSigner struct {
	accessKey, secretKey, sessionToken string
	region, service, host              string
}

func newAWSSigner(o dto.ElasticConnectionParams, host string) *awsSigner {
	if o.AuthType != dto.ElasticAuthAWS {
		return nil
	}

	// Neither part can contain a colon.
	secret, token, _ := strings.Cut(strings.TrimSpace(o.Password), ":")

	return &awsSigner{
		accessKey: strings.TrimSpace(o.Username), secretKey: secret, sessionToken: token, region: strings.TrimSpace(o.AWSRegion), host: host,
		// OpenSearch Serverless is a service of its own.
		service: lo.Ternary(strings.Contains(host, ".aoss.amazonaws."), "aoss", "es"),
	}
}

func hashHex(b []byte) string {
	sum := sha256.Sum256(b)

	return hex.EncodeToString(sum[:])
}

func hmacSHA256(key []byte, text string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(text))

	return h.Sum(nil)
}

func (s *awsSigner) sign(r *http.Request, body []byte, now time.Time) {
	r.Host = s.host
	r.Header.Set("X-Amz-Content-Sha256", hashHex(body))

	if s.sessionToken != "" {
		r.Header.Set("X-Amz-Security-Token", s.sessionToken)
	}

	r.Header.Set("Authorization", s.authorization(r, hashHex(body), now))
}

// authorization signs the host and every X-Amz- header of the request.
func (s *awsSigner) authorization(r *http.Request, bodyHash string, now time.Time) string {
	stamp := now.UTC().Format("20060102T150405Z")
	r.Header.Set("X-Amz-Date", stamp)

	names := []string{"host"}

	for name := range r.Header {
		if strings.HasPrefix(name, "X-Amz-") {
			names = append(names, strings.ToLower(name))
		}
	}

	slices.Sort(names)

	headers := strings.Join(lo.Map(names, func(n string, _ int) string {
		return n + ":" + lo.Ternary(n == "host", r.Host, r.Header.Get(n)) + "\n"
	}), "")
	signed := strings.Join(names, ";")

	// The path is encoded once for the request and once more for the signature.
	path := strings.Join(lo.Map(strings.Split(r.URL.EscapedPath(), "/"), func(seg string, _ int) string {
		return strings.ReplaceAll(url.QueryEscape(seg), "+", "%20")
	}), "/")

	canonical := strings.Join([]string{r.Method, lo.CoalesceOrEmpty(path, "/"), r.URL.RawQuery, headers, signed, bodyHash}, "\n")
	scope := strings.Join([]string{stamp[:8], s.region, s.service, "aws4_request"}, "/")

	key := []byte("AWS4" + s.secretKey)
	for part := range strings.SplitSeq(scope, "/") {
		key = hmacSHA256(key, part)
	}

	signature := hex.EncodeToString(hmacSHA256(key, "AWS4-HMAC-SHA256\n"+stamp+"\n"+scope+"\n"+hashHex([]byte(canonical))))

	return "AWS4-HMAC-SHA256 Credential=" + s.accessKey + "/" + scope + ", SignedHeaders=" + signed + ", Signature=" + signature
}
