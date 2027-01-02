# BitQate CLI

Command-line interface for the BitQate public API (`/v1`). Manage VPSes and
container servers from a terminal, a script, or an agent — using scoped API
tokens instead of your account session.

## Install

```sh
npm i -g @bitqate/cli
```

Or with [uv](https://docs.astral.sh/uv/), no Node required. `uvx` runs it
without installing, `uv tool install` puts it on your PATH:

```sh
uvx bitqate --help
uv tool install bitqate
```

`pipx install bitqate` and `pip install bitqate` work too. The PyPI wheels
wrap the standalone binaries below and cover Linux x64/arm64 (glibc), macOS
(Intel and Apple silicon) and Windows x64.

Standalone binaries for Linux, macOS and Windows are attached to each release
alongside `SHA256SUMS`. Verify a download with:

```sh
sha256sum -c SHA256SUMS --ignore-missing
```

From source (requires Bun for development):

```sh
git clone https://github.com/bitqate/cli.git
cd cli
bun install
bun run build
node dist/bitqate.js --help
```

The bundle needs Node.js 24 or newer and also runs under Bun.

## Quick start

```sh
bitqate login
```

That opens portal.bitqate.com in your browser, shows a one-time code, and
asks you to approve this computer. No token to create or copy. Over SSH or
anywhere without a browser, use `bitqate login --no-browser` and open the
printed link on any device. The CLI gets its own token, valid for 90 days,
which `bitqate logout` revokes. If a command needs a login and you aren't
logged in, or the login expired, the CLI offers to log you in on the spot.

Then deploy something:

```sh
bitqate deploy                       # pick: this folder, a popular app, a database, a game server, any image
bitqate deploy --database postgres   # prints host, port, password and a connection string when ready
bitqate vms create                   # a VPS, with an interactive wizard
bitqate vms network dizzy-puma       # rDNS, DNS resolvers and IPv6 for a VPS
```

`bitqate deploy` links the folder to its server in `.bitqate.json`. From then
on, commands run in that folder (or below it) act on that server when you
don't name one:

```sh
bitqate status                       # the linked server
bitqate logs -f                      # follow its output
bitqate env set API_KEY=secret --restart
bitqate env pull .env.local          # write its variables to a dotenv file
bitqate restart
bitqate open                         # its dashboard page
```

`bitqate link [server]` links a folder to an existing server and
`bitqate unlink` removes the link. `BITQATE_SERVER=<name>` overrides the link
for one shell or CI job. Outside a linked folder, `bitqate status` and
`bitqate ls` list everything you run.

For CI and scripts, use an API token from **Settings → API tokens** instead:

```sh
printf '%s' "$TOKEN" | bitqate login --token-stdin
# or set BITQATE_TOKEN
```

On a terminal, most commands go further: `bitqate vms list` prints a table
with coloured status dots and short IDs, `bitqate vms get dizzy-puma` a
detail view with next-step hints, and `bitqate vms create` a full
interactive wizard (region, OS, size presets with monthly prices, SSH key
picker, review and confirm). Everything still works non-interactively —
every question maps to a flag.

```
$ bitqate vms stop dizzy-puma --wait
⠋ Stopping dizzy-puma  stopping · 0:03
✓ Stopped dizzy-puma
```

Tokens are stored per profile in `~/.config/bitqate/config.json` (mode 0600).
Manage them with `auth status`, `auth list`, `auth switch`, `logout`.
`BITQATE_TOKEN` always takes precedence over the stored profile.

## Token scopes

Each command declares the scope it needs (`bitqate help <command>` shows it,
and `bitqate schema` lists all of them for agents).

| Scope | Unlocks | Notes |
| --- | --- | --- |
| `account:read` | `account`, `workspaces list`, `transactions list` | read-only |
| `vms:read` | `vms list/get/os/nodes/network/networking/stats/wait/ssh/open`, `vms backups list`, `vms snapshots list`, `vms ipv6 list`, `vms private-network get`, `ssh` | read-only |
| `vms:power` | `vms start/stop/restart` | |
| `vms:write` | `vms create/clone/resize/rename/auto-renew/renew/rdns/dns`, `vms ipv6 add/rdns/remove`, `vms private-network enable/disable`, `vms backups create`, `vms snapshots create` | **can charge your balance**; `ipv6 remove` is destructive |
| `vms:delete` | `vms delete/reinstall`, `vms backups restore/delete`, `vms snapshots rollback/delete` | **destroys data** |
| `servers:read` | `servers list/get/install-state/logs/wait/open`, `logs`, `link`, `servers backups list`, `servers schedules list`, `servers deployments list/get/logs`, `servers health get`, `servers app get`, `servers db import-status`, `servers network get`, `servers public-access get` | read-only |
| `servers:power` | `servers start/stop/restart`, `restart`, `servers command`, `servers schedules run` | |
| `servers:write` | `deploy`, `env list/set/unset/pull`, `servers create/renew/auto-renew/rename/resize/ports/startup/deploy`, `servers backups create/keep/release`, `servers schedules create/enable/disable/delete` (power and command steps also need `servers:power`), `servers deployments redeploy/rollback`, `servers health set/clear`, `servers app set`, `servers db import` (destructive), `servers network enable/disable`, `servers public-access enable/disable` | **can charge your balance** |
| `servers:delete` | `servers delete/reinstall`, `servers backups restore/delete` | **destroys data** |
| `projects:read` | none yet; `GET /v1/projects` in the API | read-only |
| `projects:write` | `deploy` with a `bitqate.toml` or `--compose`, together with `servers:read` and `servers:write` | |
| `webhooks:read` | none yet; `GET /v1/webhooks` in the API | read-only |
| `webhooks:write` | none yet; creating, changing, testing and deleting webhooks in the API | |
| any valid token | `prices`, `vms nodes`, `vms os`, `servers regions`, `auth status`, `open`, `status`, `ls` | `status` and `ls` show what the token's read scopes allow |

Deliberately absent from API tokens: changing passwords, console tickets,
buying IP addresses, git connect/disconnect, and anything admin.

## Command reference

Top level: `login [--no-browser|--with-token|--token-stdin]`, `logout`,
`deploy [path]` (alias `up`), `link [server]`, `unlink`, `status [server]`,
`ls`, `open [name]`, `auth status|list|switch`, `account`,
`workspaces list`, `transactions list [--workspace <id>] [--limit <n>]`,
`prices`, `schema`, `version` (or `-v`), `completion bash|zsh|fish`,
`help <command>`.

Shortcuts: `logs` = `servers logs`, `restart` = `servers restart`,
`ssh` = `vms ssh`, `up` = `deploy`.

```
deploy   [path] [--server <name> | --new] [--image <ref> | --database <engine> | --game <name>]
                [--name <n>] [--region <r>] [--memory-mb <n>] [--cpus <n>] [--disk-gb <n>]
                [--env K=V ...] [--env-file <path>] [--dockerfile <path>] [--write-dockerfile]
                [--compose | --compose-file <file>] [--no-platform-config] [--input k=v ...]
                [--workspace <id>] [-m <text>] [--no-follow] [--wait-timeout <s>] [--dry-run]

env      list [-s <server>]                        # `bitqate env` alone lists too
env      set KEY=value ... [-f <.env>] [-s <server>] [--restart]
env      unset KEY ... [-s <server>] [--restart]
env      pull [file] [-s <server>]                 # default .env; --yes overwrites

vms      list | get <id> | nodes | os [--node <id>]
vms      create --node <n> --os <os> --memory-mb <n> --cpus <n> --disk-gb <n>
                [--name <n>] [--ssh-key-file <path.pub>] [--workspace <id>]
                [--no-auto-renew] [--ipv6-only] [--wait] [--wait-timeout <s>] [--dry-run]
vms      start|stop|restart <id> [--wait] [--wait-timeout <s>]
vms      resize <id> [--memory-mb|--cpus|--disk-gb]
vms      rename <id> <name> | auto-renew <id> on|off | renew <id>
vms      reinstall <id> --os <id> | delete <id>        # destructive
vms      backups list|create <id>
vms      backups restore|delete <id> <token>          # destructive
vms      snapshots list <id> | create <id> --name <n>
vms      snapshots rollback|delete <id> <snapshot>     # destructive
vms      clone <id> --name <n> [--no-auto-renew] [--ipv6-only] [--wait] [--wait-timeout <s>]
vms      ssh <id> [--user <name>] [-- <ssh args>]
vms      network <id> | networking <id>                # interactive on a TTY
vms      rdns <id> [--address <ip>] [--hostname <name> | --clear]
vms      dns <id> [--address <ip>] [--servers cloudflare|google|quad9|"<ip> <ip>" | --reset]
vms      ipv6 list|add <id> [--block <prefix>]
vms      ipv6 rdns <id> --address <ip> [--hostname <name> | --clear]
vms      ipv6 remove <id> --address <ip> ...                    # destructive
vms      stats <id> [--range hour|day|week|month|year] [--cf AVERAGE|MAX]
vms      wait <id> --status <s> [--wait-timeout <s>]

servers  list | get <id> | regions
servers  create --name <n> --region <daemonId> --memory-mb <n> --cpus <n>
                --disk-gb <n>  plus exactly one of:
                --image <ref> | --database postgres|mysql|mongo|redis
                | --egg-url <url> | --game <name> | --dockerfile <path> | --git
                | --dir <path>
                [--env K=V ...] [--env-file <path>] [--startup <cmd>] [--workspace <id>]
                [--no-auto-renew] [--wait] [--wait-timeout <s>] [--dry-run]
servers  start|stop|restart <id> [--wait] [--pull]
servers  reinstall <id> [--image|--egg-url] | delete <id>   # destructive
servers  renew <id> | auto-renew <id> on|off | rename <id> <name>
servers  resize <id> [--memory-mb|--cpus|--disk-gb]
servers  ports <id> [--port internal[:tcp|udp] ...]
servers  startup <id> [--command <cmd>] [--env K=V ...] [--env-file <path>]
servers  install-state <id> | wait <id> --status <s>
servers  backups list|create <id>
servers  backups restore|delete <id> <backupId>             # destructive
servers  backups keep|release <id> <backupId>
servers  schedules list <id>
servers  schedules create <id> --do <step> [--do <step> ...] [--name <n>]
                (--every daily|weekly|<weekday>|<n>h [--at HH:MM] | --cron <expr>)
                [--timezone <zone>] [--keep <n>] [--only-when-online]
servers  schedules run|enable|disable|delete <id> <schedule>
servers  command <id> "<command>"
servers  deploy <id> [--dir <path>] [--dockerfile <path>] [--write-dockerfile]
                [-m <text>] [--follow] [--wait-timeout <s>]
servers  deployments list <id> | get|logs <id> <deployId>
servers  deployments redeploy|rollback <id> [deployId] [--follow]
servers  logs <id> [-f] [--tail <n>] [--since 10m|<date>] [-t]
servers  health get <id> | clear <id>
servers  health set <id> [--type http|tcp] [--path /healthz] [--interval <s>]
                [--timeout <s>] [--failures <n>] [--grace <s>] [--no-restart]
servers  app get <id>
servers  app set <id> [--port <n>] [--data-path <path>]
                [--reset-port] [--reset-data-path]
servers  db import <id> (--from-url <url> | --from-url-stdin)       # destructive
                [--database <name>] [--replace] [--no-follow]
servers  db import-status <id> <jobId>
servers  network get <id> | enable <id> [--hostname <name>] | disable <id>
servers  public-access get <id> | enable <id> | disable <id>
```

Every `<id>` above is optional for servers in a linked folder. `env set`
and `servers startup --env` add to the server's variables and keep the
rest; variables apply on the next restart (`--restart` does it now).

Schedule steps run in order: `backup`, `start`, `stop`, `restart`,
`"wait 5m"` or `"command <text>"`. A run stops at the first step that fails.

`servers logs` prints the container's own output; `-f` keeps streaming
across restarts and redeploys until Ctrl-C (NDJSON `{"t","line"}` with
`--json`). `deployments rollback` puts an earlier successful deployment back
(default: the one before the live version). The node keeps the last 3 builds
and reuses them; older git deployments are rebuilt from their exact commit.
`restart --pull` pulls the newest image for the server's tag first, so
`:latest`-style tags move to the registry's current release.
`deployments redeploy` builds a deployment's exact commit again, for example
to retry a failed build (default: the newest deployment).
`health set` makes git deploys wait for the check before switching traffic,
restores the previous version when a deploy never passes it, and restarts a
running server that keeps failing (at most 3 times an hour).
`app set` changes the port a git-deployed app listens on inside the container
(default 8000, set via `PORT`) and the path its persistent volume is mounted
at (default `/app/data`), applying on the next deploy or restart.
`network enable` puts the server on its workspace's private network: servers
on the same node reach each other at `<hostname>.internal`, from the
server's next restart.
`public-access disable` makes a server internal only: no public ports or
HTTPS addresses, reachable only at `<hostname>.internal`. It needs the
private network.

`--cpus` accepts fractions (`1.5` → 150 CPU units on servers, `1.5` cores on
VMs). `servers create --git` creates the server only; connect the repository
in the dashboard afterwards, or upload local code with
`servers deploy <id> --dir .`

## Using with agents and CI

- `BITQATE_TOKEN` supplies the token without touching the config file.
- `BITQATE_SERVER` and `BITQATE_VM` pick the server or VM a command acts on
  when you don't name one. `BITQATE_SERVER` wins over `.bitqate.json`.
- `BITQATE_PROFILE` picks a profile like `--profile`. `NO_COLOR` turns
  colour off and `FORCE_COLOR` turns it on when output isn't a terminal.
- Global flags work in any position: `bitqate --json vms list` and
  `bitqate vms list --json` are equivalent, and `--profile ci` works
  before or after the command.
- `--json` (or `BITQATE_OUTPUT=json`) prints the API payload without
  `success`: lists as arrays, objects as objects, actions as
  `{ id?, message, ... }`. Errors go to stderr as
  `{"error":{"code","message","status?","retry_after?"}}`. In human mode
  errors print as `error: <message>` with an optional `hint:` line.
- Exit codes: 0 ok · 1 server/network · 2 usage or 400/422 · 3 missing/bad
  token or 401 · 4 403 (including missing scope) · 5 404 · 6 409 · 7 429 ·
  8 402 · 9 wait timeout · 130 user cancel (Ctrl-C/Esc in a prompt or wait).
- `bitqate schema` dumps every command, flag, scope and destructive marker as
  JSON — designed for tool discovery by agents.
- Aliases work everywhere: `vm`/`srv`/`server` for `vms`/`servers`,
  `ls`/`show`/`info`/`rm`/`remove`/`destroy`/`new` for
  `list`/`get`/`delete`/`create`, `vars` for `env`, and `whoami` for
  `account`. They appear in help, completion and `schema`.
- Any VM/server argument accepts a name, a short ID prefix, a full UUID,
  or, in a folder deployed from a compose file or `bitqate.toml`, a service
  name. Names resolve via the list endpoint (needs the matching `:read`
  scope); a UUID is used directly with no list call. Ambiguous matches
  open a picker on a TTY or print the candidates otherwise. With no
  argument and no link, a TTY opens a picker; otherwise the command fails
  with a usage error naming the ways to choose one.
- On a TTY, `vms create` and `servers create` run interactive wizards
  (game-server catalog included: `--game paper`). `--dry-run` prints the
  request body instead of sending it; `--yes` skips the final confirm.
  Both return as soon as the API accepts the request; pass `--wait` to
  block until a VM is running or a game server has finished installing.
  `servers create --dockerfile` always waits for the build.
- `ssh <name>` connects over SSH; arguments after `--` go to `ssh`
  (`bitqate ssh box -- -L 8080:localhost:80`). With `--json` it prints
  `{host, user, port, host_key_fingerprint}` instead. `open <name>`
  (or `vms open` / `servers open`) opens the dashboard in a browser.
- `-y/--yes` is required for destructive commands when not on a TTY; on a
  TTY you're asked to type the resource name back.
- `--dry-run` prints the method, URL and JSON body without sending anything.
- `-q/--quiet` prints only resource IDs, one per line — easy to pipe.
- `--verbose` writes `METHOD url -> status (ms)` to stderr; tokens are never
  logged.
- Prefer least-privilege tokens with an expiry for CI (e.g. only
  `vms:read`+`vms:power` for a restart cron).

## Configuration

`config.json` lives in `BITQATE_CONFIG_DIR` > `$XDG_CONFIG_HOME/bitqate` >
`~/.config/bitqate` and looks like
`{"version":1,"current":"default","profiles":{"default":{"token":"bqat_..."}}}`.
The CLI only talks to `https://api.bitqate.com`. No flag, environment variable or
config key changes that, so a token is never sent anywhere else.

## Deploy local code

Run `bitqate deploy` in your project folder. The first time, it asks whether
to create a new server or use an existing one, then saves the choice in
`.bitqate.json`, so later runs just upload and stream the build. With no
Dockerfile, it detects the project type (Node.js, Python, Go, Rust, PHP,
Ruby, Java, static sites) and deploys with a generated one, without adding
anything to your folder. Pass `--write-dockerfile` to save it to the folder
instead. Your app should listen on `0.0.0.0` and the `PORT` environment
variable.

`bitqate servers deploy <server> --dir .` packages a directory and deploys it the same way a push does, without going through GitHub. `servers create ... --dir . --wait` creates a server from local code in one step. Useful flags: `--dockerfile <path>` picks a Dockerfile inside the directory (default `Dockerfile`), `-m`/`--message <text>` sets the deployment message, and `--follow` streams the build logs.

Inside a git work tree, tracked files plus untracked files that are not gitignored are sent. Outside git, everything is sent except default excludes (`node_modules`, `.git`, `.next`, `.venv` and similar). `.dockerignore` filters on top either way, and the Dockerfile is always included.

The archive must compress to 50 MB or less, so leave dependencies and build output out; they're rebuilt on the server. Your server's environment variables are available while the image builds and when it runs. Uploaded deployments can't be redeployed because their files aren't kept. They can be rolled back to while they're among the last 3 builds the node keeps, and on a GitHub-connected server the next push replaces the upload.

### Deploy a stack with bitqate.toml

When the folder has a `bitqate.toml`, `bitqate deploy` deploys every service
it defines together, the same way the dashboard does: one server per service,
grouped in a new project and sharing a private network. Services with a
`dockerfile` are built from the folder, services with an `image` run that
image. The same file works from the dashboard's GitHub flow.

```toml
secrets = ["db_password"]

[services.db]
image = "postgres:18"
env = { POSTGRES_USER = "app", POSTGRES_PASSWORD = "{{secrets.db_password}}", POSTGRES_DB = "app" }

[services.web]
dockerfile = "Dockerfile"
port = 3000
env = { DATABASE_URL = "postgres://app:{{secrets.db_password}}@{{services.db.host}}:{{services.db.port}}/app" }
```

```sh
bitqate deploy --name shop --region <region>      # creates shop-db and shop-web
bitqate deploy --input admin_email=me@example.com # values for [[inputs]]
bitqate deploy --dry-run                          # print the plan and cost only
```

Servers are created first, joined to the private network as
`<name>-<service>.internal`, then started in dependency order. The servers are
saved in `.bitqate.json`, so the next `bitqate deploy` re-uploads the
`dockerfile` services; edits to `bitqate.toml` itself apply when you deploy
the stack again from a fresh folder. `{{public.<port>}}` placeholders are only
supported from the dashboard for now. Pass `--server` or `--compose` to
deploy the folder another way.

## License

Apache License 2.0. See [LICENSE](LICENSE). The license does not grant rights to
the BitQate name or logo.

## Update checks

The CLI checks for a newer release at most once an hour and prints how to update. You see the notice once a day for each release, and every time you run `bitqate` on its own or `bitqate version`. The check goes through `https://api.bitqate.com/public/cli/version`, an anonymous endpoint: no token and nothing else is sent. It's skipped in CI, in `--json`/`--quiet` output, and when stderr isn't a terminal; `bitqate version` always checks, except in CI. Set `BITQATE_NO_UPDATE_CHECK=1` to disable it entirely.
