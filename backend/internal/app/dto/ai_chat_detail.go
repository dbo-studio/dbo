package dto

type (
	AiChatDetailRequest struct {
		AiChatID uint
		// BeforeID asks for the messages older than this one instead of a page, so new messages do not shift it.
		BeforeID uint
		PaginationRequest
	}

	AiChatDetailResponse struct {
		ID        uint              `json:"id"`
		Title     string            `json:"title"`
		Pinned    bool              `json:"pinned"`
		Context   *AiContextOptions `json:"context,omitempty"`
		CreatedAt string            `json:"createdAt"`
		Messages  []AiMessage       `json:"messages"`
		// HasMore tells that the chat has messages older than these.
		HasMore bool `json:"hasMore"`
	}
)
