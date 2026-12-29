package dto

import (
	"errors"
	"net/url"
	"strings"

	"github.com/invopop/validation"
)

const (
	ElasticAuthNone   = "none"
	ElasticAuthBasic  = "basic"
	ElasticAuthAPIKey = "apiKey"
	ElasticAuthBearer = "bearer"
	// ElasticAuthAWS signs each request (SigV4) for Amazon OpenSearch Service.
	ElasticAuthAWS = "aws"
)

// ElasticConnectionParams are the stored options of an Elasticsearch or OpenSearch connection. The one secret (the
// password, API key, bearer token or AWS secret key, per AuthType) travels in Password and is moved to the secret store
// on create. For AWS, Username is the access key id and Password is "secretKey" or "secretKey:sessionToken".
type ElasticConnectionParams struct {
	URI      string `json:"uri"`
	AuthType string `json:"authType"`
	Username string `json:"username"`
	Password string `json:"password,omitempty"`
	// AWSRegion is the region of the signed endpoint, with AuthType "aws".
	AWSRegion string `json:"awsRegion,omitempty"`
	// IndexPattern limits the tree to matching indices; empty shows all of them.
	IndexPattern string `json:"indexPattern"`
	// TLSInsecure skips server certificate verification.
	TLSInsecure bool   `json:"tlsInsecure"`
	CACert      string `json:"caCert,omitempty"`     // PEM text or a file path
	ClientCert  string `json:"clientCert,omitempty"` // PEM text or a file path
	// ClientKey is a file path only: a key is a secret, and options are stored in plain text.
	ClientKey string               `json:"clientKey,omitempty"`
	SSH       *ConnectionSSHParams `json:"ssh,omitempty"`
}

func (p ElasticConnectionParams) Validate() error {
	u, err := url.Parse(p.URI)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return validation.Errors{"uri": errors.New("must be an http:// or https:// address")}
	}

	if u.RawQuery != "" || u.Fragment != "" {
		return validation.Errors{"uri": errors.New("must not have a query string")}
	}

	if strings.Contains(p.ClientKey, "-----BEGIN") {
		return validation.Errors{"clientKey": errors.New("must be a file path, so the key is not stored with the connection")}
	}

	if strings.ContainsAny(p.IndexPattern, "/?#\\ \"<>|") {
		return validation.Errors{"indexPattern": errors.New("must be index names or patterns, separated by commas")}
	}

	return validation.ValidateStruct(&p,
		validation.Field(&p.AuthType, validation.In("", ElasticAuthNone, ElasticAuthBasic, ElasticAuthAPIKey, ElasticAuthBearer, ElasticAuthAWS)),
		validation.Field(&p.Username, validation.Required.When(p.AuthType == ElasticAuthBasic || p.AuthType == ElasticAuthAWS)),
		validation.Field(&p.AWSRegion, validation.Required.When(p.AuthType == ElasticAuthAWS)),
		validation.Field(&p.SSH),
	)
}
