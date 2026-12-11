export interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress: string;
}

// API esposta dal preload al renderer come window.api
export interface HdApi {
  getMyself: () => Promise<JiraUser>;
}
