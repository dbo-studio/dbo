package aiProvider

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"syscall"
	"time"

	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/openai/openai-go/v2"
	"github.com/openai/openai-go/v2/option"
)

var errPrivateAddress = errors.New("this server does not let members use a private or local AI address; ask an administrator")

// newClient is the only way to build a client: openai.NewClient on its own sends the server's OPENAI_API_KEY,
// OPENAI_ORG_ID and OPENAI_PROJECT_ID to whatever URL the user typed.
func newClient(ctx context.Context, provider *model.AiProvider, timeout time.Duration) openai.Client {
	options := []option.RequestOption{
		option.WithHeaderDel("OpenAI-Organization"),
		option.WithHeaderDel("OpenAI-Project"),
		option.WithBaseURL(provider.URL),
		option.WithRequestTimeout(timeout),
	}

	// Ollama and local OpenAI servers often have no key.
	if provider.APIKey != nil && *provider.APIKey != "" {
		options = append(options, option.WithAPIKey(*provider.APIKey))
	} else {
		options = append(options, option.WithHeaderDel("Authorization"))
	}

	if !mayUsePrivateAddress(ctx) {
		options = append(options, option.WithHTTPClient(publicOnlyClient))
	}

	return openai.NewClient(options...)
}

// mayUsePrivateAddress is true on desktop, without a login, and for admins. A member of a shared server could
// otherwise reach the server's own network. AI_ALLOW_PRIVATE_URLS=1 opens it, for a shared Ollama for example.
func mayUsePrivateAddress(ctx context.Context) bool {
	return helper.CtxUserID(ctx) == "" || helper.CtxUserRole(ctx) == string(model.UserRoleAdmin) || os.Getenv("AI_ALLOW_PRIVATE_URLS") == "1"
}

// publicOnlyClient checks the address it really dials, so a name or a redirect that leads to a private one is refused too.
var publicOnlyClient = func() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DialContext = (&net.Dialer{
		Timeout:   30 * time.Second,
		KeepAlive: 30 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}

			if ip := net.ParseIP(host); ip == nil || helper.IsInternalIP(ip) {
				return errPrivateAddress
			}

			return nil
		},
	}).DialContext

	return &http.Client{Transport: transport}
}()
