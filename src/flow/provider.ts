// Which server hosts origin, and the words that server uses. Pure.
import { parseGitHubRemote } from "./mapping";

export type Provider = "github" | "gitlab";
export type ProviderSetting = "auto" | Provider;
/** For GitLab, `owner` is the whole group path, which may be nested. */
export interface RepoRef {
  owner: string;
  name: string;
}

export const DEFAULT_GITLAB_URL = "https://gitlab.com";

export const WORDS = {
  github: { name: "GitHub", request: "pull request", Request: "Pull request", short: "PR", mark: "#", ci: "CI" },
  gitlab: { name: "GitLab", request: "merge request", Request: "Merge request", short: "MR", mark: "!", ci: "pipeline" }
} as const;

export const providerSetting = (value: unknown): ProviderSetting =>
  value === "github" || value === "gitlab" ? value : "auto";

function server(url: string): URL | null {
  try {
    const u = new URL(url.trim() || DEFAULT_GITLAB_URL);
    return u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

export const gitLabHost = (url: string): string => server(url)?.host ?? url.trim();

/** Matches a remote against the configured GitLab server only, so its token is never used for another host. */
export function parseGitLabRemote(remote: string, serverUrl: string): RepoRef | null {
  const base = server(serverUrl);
  if (!base) return null;
  const text = remote.trim();
  let path: string;
  const scp = /^[\w.-]+@([^/:\s]+):(?!\/)(\S+)$/.exec(text);
  if (scp) {
    if (scp[1].toLowerCase() !== base.hostname) return null;
    path = scp[2];
  } else {
    let u: URL;
    try {
      u = new URL(text);
    } catch {
      return null;
    }
    // SSH has its own port, so only the host name has to match there.
    if (u.protocol === "ssh:" && u.hostname.toLowerCase() === base.hostname) path = u.pathname.slice(1);
    else if (u.protocol === "https:" && u.host === base.host) {
      const prefix = `${base.pathname.replace(/\/+$/, "")}/`; // GitLab may be served under a folder
      if (!u.pathname.startsWith(prefix)) return null;
      path = u.pathname.slice(prefix.length);
    } else return null;
  }
  const parts = path
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .split("/");
  if (parts.length < 2 || parts.some((p) => !/^[\w.-]+$/.test(p) || /^\.+$/.test(p))) return null;
  const name = parts.pop() as string;
  return { owner: parts.join("/"), name };
}

export function detectProvider(
  setting: ProviderSetting,
  remote: string,
  gitlabUrl: string
): { provider: Provider; repo: RepoRef | null } {
  const github = setting === "gitlab" ? null : parseGitHubRemote(remote);
  if (github || setting === "github") return { provider: "github", repo: github };
  const gitlab = parseGitLabRemote(remote, gitlabUrl);
  return { provider: gitlab || setting === "gitlab" ? "gitlab" : "github", repo: gitlab };
}

/** What to tell the person when origin does not belong to the selected provider. */
export function unmatchedRemote(setting: ProviderSetting, gitlabUrl: string): string {
  const host = gitLabHost(gitlabUrl);
  if (setting === "github")
    return "Provider is GitHub, but origin is not a github.com repository. Switch the provider or check the remote.";
  if (setting === "gitlab")
    return `Provider is GitLab, but origin is not on ${host}. Set devtool.gitlab.url to your server, or switch the provider.`;
  return `origin is neither on github.com nor on ${host}. For another GitLab server, set devtool.gitlab.url.`;
}
