import { readFile, writeFile, mkdir } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN: skipping fetch.');
  process.exit(0);
}
const config = JSON.parse(await readFile(new URL('config.json', import.meta.url)));
const login = config.username === 'YOUR-USERNAME' ? process.env.GITHUB_REPOSITORY_OWNER : config.username;

const query = `query($login: String!, $after: String) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount contributionLevel } } }
    }
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes { isFork stargazerCount languages(first: 20) { edges { size node { name } } } }
    }
  }
}`;

let after = null, user, stars = 0;
const languages = {};
do {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'user-agent': 'profile-cards' },
    body: JSON.stringify({ query, variables: { login, after } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors || !json.data?.user) throw new Error(JSON.stringify(json.errors ?? json));
  user = json.data.user;
  for (const repo of user.repositories.nodes) {
    stars += repo.stargazerCount;
    if (!repo.isFork) for (const e of repo.languages.edges) languages[e.node.name] = (languages[e.node.name] ?? 0) + e.size;
  }
  const page = user.repositories.pageInfo;
  after = page.hasNextPage ? page.endCursor : null;
} while (after);

const c = user.contributionsCollection;
const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const data = {
  commits: c.totalCommitContributions,
  prs: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  stars,
  repos: user.repositories.totalCount,
  followers: user.followers.totalCount,
  total: c.contributionCalendar.totalContributions,
  days: c.contributionCalendar.weeks.flatMap((w) => w.contributionDays)
    .map((d) => ({ date: d.date, count: d.contributionCount, level: levels.indexOf(d.contributionLevel) })),
  languages,
};
await mkdir(new URL('data/', import.meta.url), { recursive: true });
await writeFile(new URL('data/github.json', import.meta.url), JSON.stringify(data));
console.log(`Saved data for ${login}.`);
