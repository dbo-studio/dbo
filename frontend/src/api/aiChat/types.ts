export type CreateChatRequestType = {
  title: string;
  connectionId: number | string;
};

export type AiChatRequestType = {
  connectionId: number | string;
  search?: string;
  page?: number;
  count?: number;
};

export type AiChatDetailRequestType = {
  id: number | string;
  /** Reads the messages older than this one instead of a page. */
  beforeId?: number;
  page?: number;
  count?: number;
};

export type ChangesetPreview = {
  queries: string[];
  version: string;
};
