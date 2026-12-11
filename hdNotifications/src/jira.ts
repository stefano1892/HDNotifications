// importo net perché passa dal proxy aziendale
import { net } from "electron";
import { JiraUser } from "./types";

function getConfig() {
  const baseUrl = process.env.JIRA_BASE_URL
  const email = process.env.JIRA_EMAIL
  const token = process.env.JIRA_API_TOKEN

  if(!baseUrl || !email || !token) {
    throw new Error("Mancano JIRA_BASE_URL o JIRA_EMAIL o JIRA_API_TOKEN")
  }

  return {baseUrl, email, token}
}

function authHeader(email: string, token: string) {
  const encoded = Buffer.from(`${email}:${token}`).toString('base64');
  return `Basic ${encoded}`
}

export async function getMyself(): Promise<JiraUser> {
  const { baseUrl, email, token } = getConfig();

  const response = await net.fetch(`${baseUrl}/rest/api/3/myself`, {
    method: 'GET',
    headers: {
      Authorization: authHeader(email, token),
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Jira ha risposto ${response.status} ${response.statusText}`);
  }

  return (await response.json()) as JiraUser;
}