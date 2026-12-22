# Private Minutt: setup

Your PC collects prices, a private GitHub repo stores them, and Cloudflare shows the site to you alone.
Do the steps in order. The public site keeps working until step 5.

## 1. GitHub key (read only)
GitHub, Settings, Developer settings, Fine-grained tokens, Generate. Only this repository, **Contents: Read-only**, nothing else.
Paste it straight into Cloudflare in step 2. Never put it in a file or a chat.

## 2. Cloudflare
1. Workers & Pages, Create, import this repository. Branch: `private`. Deploy command: `npx wrangler deploy`.
2. Open the new `minutt` Worker. Until step 3 is done it answers "Private" to everyone, which is correct.
3. Settings, Variables and Secrets: add `GITHUB_TOKEN` as a **Secret**.

## 3. Login
1. Turn on Cloudflare Access for the `minutt` Worker, with a policy that allows only your email. One-time PIN is enough.
2. Add three more variables to the Worker:
   - `TEAM_DOMAIN`: your team address, like `name.cloudflareaccess.com`
   - `POLICY_AUD`: the Application Audience (AUD) tag of the Access application
   - `OWNER_EMAIL`: your email
3. Open the site, log in, and check that charts load. Then open it in a private window: you should only see a login page.

## 4. PC collector (Windows)
1. Install Python and Git, clone the repo, switch to the `private` branch.
2. On GitHub, Actions tab: disable *Collect prices* and *Collect all of Europe*. Two collectors on the same branch block each other.
3. Double-click `pc/start.bat`. Git asks you to log in to GitHub the first time.
4. To start it with Windows: Win+R, `shell:startup`, and put a shortcut to `start.bat` there. The PC must not sleep during market hours.

## 5. Go private
1. On the old site: Paper, Account settings and backup, Save backup file. Load it on the new site.
2. When everything works, change the repo to Private in its GitHub settings.
3. Check that the old github.io address no longer opens.
