# Changelog

## [1.2.3](https://github.com/bitqate/cli/compare/v1.2.2...v1.2.3) (2027-01-02)


### Bug Fixes

* **cli:** accept a workspace name for transactions ([54c1b2f](https://github.com/bitqate/cli/commit/54c1b2f8698df1dc28d94a5ee49e2614b35ab02d))
* **cli:** ignore empty token and profile variables ([c2ade09](https://github.com/bitqate/cli/commit/c2ade094e138cfe4f19b6a272efda2be9cc6127d))
* **cli:** open the page that belongs to a full id ([fa71627](https://github.com/bitqate/cli/commit/fa7162797ea08d4e10e3a386ea3246f9f4b3259e))
* **cli:** refuse mistyped subcommands and read shortcuts after global flags ([e40f254](https://github.com/bitqate/cli/commit/e40f2545e25fb3295403346ccde45619da56e5e0))
* **cli:** say what power and auto-renew commands did ([a6ba7b7](https://github.com/bitqate/cli/commit/a6ba7b7a9683932ef89c6f226c28989e1c767f9d))
* **cli:** warn when logout leaves a token valid and honour dry runs ([b7e70ec](https://github.com/bitqate/cli/commit/b7e70ec2c60089bc2fd81db7925651ecd9dc1e60))
* **env:** keep a comment after an empty value out of the value ([5be6b51](https://github.com/bitqate/cli/commit/5be6b51dc6b23af6a0b2d0d36d2c4a1762b2d80c))
* **games:** use working start lines and a password of its own per server ([31bf010](https://github.com/bitqate/cli/commit/31bf0107262c81391f7eacbd2ef2296a68958cbe))
* **logs:** keep following through stops and outages, and print every import line ([f361ac5](https://github.com/bitqate/cli/commit/f361ac59e72b8d8576b730022fbf7f675a33be3b))
* **logs:** print lines without a time only once while following ([5bbfd41](https://github.com/bitqate/cli/commit/5bbfd4108a14112ac690b4354a19c9bdb7528b65))
* **schedules:** accept only real weekday names ([5d2a5fc](https://github.com/bitqate/cli/commit/5d2a5fcf47a17c02082815d059ac7b1ff99dade2))
* **servers:** end waiting when a deployment has crashed ([628e3b2](https://github.com/bitqate/cli/commit/628e3b2d4cd85074a91384162c99866aed46004b))
* **servers:** say when the image sets the app port ([9a75fa9](https://github.com/bitqate/cli/commit/9a75fa988aeab864e5e6f547e666fb2542c86c68))
* **stack:** keep default sizes for resources a bitqate.toml leaves out ([df08168](https://github.com/bitqate/cli/commit/df08168cfec119b908352bb88a3c021c7cd6094d))
* **stacks:** accept the refuse key of an input ([dbe9c10](https://github.com/bitqate/cli/commit/dbe9c10cfcae782d24def5b2aa370a2eedac9750))
* **stacks:** name unknown keys and take passwords as typed ([668574d](https://github.com/bitqate/cli/commit/668574d4cd9bfdf1bd975328f36a8b8e150e44e0))
* **vms:** find templates by node name and round prices like the charge ([7b4570a](https://github.com/bitqate/cli/commit/7b4570aa73c1f73456a0f1a42e606f06b5b9011f))

## [1.2.2](https://github.com/bitqate/cli/compare/v1.2.1...v1.2.2) (2027-01-02)


### Bug Fixes

* repair deploy, compose, vps, database import, ssh and setup wizard faults ([58900d4](https://github.com/bitqate/cli/commit/58900d4672d00789ab91fc9c22b854afa54b75f6))

## [1.2.1](https://github.com/bitqate/cli/compare/v1.2.0...v1.2.1) (2027-01-01)


### Bug Fixes

* **cli:** keep login waiting while the browser opens ([89c5d21](https://github.com/bitqate/cli/commit/89c5d2132f02257459a055a6155c900634867373))

## [1.2.0](https://github.com/bitqate/cli/compare/v1.1.0...v1.2.0) (2027-01-01)


### Features

* **servers:** show why a dockerfile build failed ([921e02f](https://github.com/bitqate/cli/commit/921e02f8be265c2a3f5540773ea591c6324b3dc0))


### Bug Fixes

* **cli:** ask for a missing region or name the choices ([132467e](https://github.com/bitqate/cli/commit/132467e8d47a4263f0756487b41684fc8311ac25))
* **cli:** word the region and os question alike ([bfd8635](https://github.com/bitqate/cli/commit/bfd863583c44f7cb7a2987c8b237fe64102c1048))
* **deploy:** create compose projects in the chosen workspace ([e6c39cd](https://github.com/bitqate/cli/commit/e6c39cd48a739d4abd34d43565b5eee05b2829e0))
* **deploy:** wait for the saved result before reporting a followed deployment ([77e829d](https://github.com/bitqate/cli/commit/77e829d30224f011c9c355dc92762437ffe029e9))
* **games:** keep new valheim deployments unlisted until they have a password ([d8cfbde](https://github.com/bitqate/cli/commit/d8cfbde3f4ca7ab0bc1b12042b02babc3af74be2))
* **games:** start terraria with a world and reinstall with the game's own start command ([98c34d8](https://github.com/bitqate/cli/commit/98c34d880c8f1edc0e6126d62090707cd4ac718a))
* **servers:** follow a slow dockerfile build instead of giving up on it ([a17fc42](https://github.com/bitqate/cli/commit/a17fc429c977eb790aaf9b9278c996d8432d14fc))
* **servers:** keep waiting for a dockerfile build through a lost connection ([fba9363](https://github.com/bitqate/cli/commit/fba9363f913207faf5449d8ef9a858639318fff8))
* **vms:** say that a refused reverse dns change is retried ([d06b183](https://github.com/bitqate/cli/commit/d06b183fe3ccb94517d58a6a53a5e5b63e6ca487))

## [1.1.0](https://github.com/bitqate/cli/compare/v1.0.0...v1.1.0) (2026-12-26)


### Features

* **vms:** add private network commands ([7534df5](https://github.com/bitqate/cli/commit/7534df584e4293bcda11fb1e8c0e68888b8d8619))

## [1.0.0](https://github.com/bitqate/cli/compare/v0.15.0...v1.0.0) (2026-12-23)


### Bug Fixes

* **cli:** return to the prompt as soon as the overview has printed ([155cd4d](https://github.com/bitqate/cli/commit/155cd4da32376cd250edb2380859c988243a72b4))


### Performance Improvements

* **cli:** start faster from npm and the standalone binaries ([a796a55](https://github.com/bitqate/cli/commit/a796a5511fcfe07d6771df3a8f237993aecf27df))


### Miscellaneous Chores

* release 1.0.0 ([1904bda](https://github.com/bitqate/cli/commit/1904bda2380cd8df6e639e82dba1912be7a61da6))

## [0.15.0](https://github.com/bitqate/cli/compare/v0.14.0...v0.15.0) (2026-12-23)


### Features

* **cli:** fit output to the terminal and show new versions sooner ([2e34ffd](https://github.com/bitqate/cli/commit/2e34ffd5bff72b85ea9996fccb41beb3895a475a))

## [0.14.0](https://github.com/bitqate/cli/compare/v0.13.0...v0.14.0) (2026-12-23)


### Features

* **vms:** add snapshots and clone commands ([4360e56](https://github.com/bitqate/cli/commit/4360e56beefd19d8d5f3d3079d2aae884f155050))

## [0.13.0](https://github.com/bitqate/cli/compare/v0.12.0...v0.13.0) (2026-12-23)


### Features

* **deploy:** send project files so generated Dockerfiles fit the app ([f5682e6](https://github.com/bitqate/cli/commit/f5682e6c175fbc80ffe2f6b7a753b042115f79be))


### Bug Fixes

* **cli:** name the --name value in the schedules help ([f07d81c](https://github.com/bitqate/cli/commit/f07d81cf29c822b21b25f1b94f6ec92b01c54772))

## [0.12.0](https://github.com/bitqate/cli/compare/v0.11.0...v0.12.0) (2026-12-22)


### Features

* **servers:** add schedules, console commands and kept backups ([b03f7ab](https://github.com/bitqate/cli/commit/b03f7ab0a87eaaaa07529610b49949fbad9e08a1))


### Bug Fixes

* **cli:** use the linked server when only the second argument is given ([eca73a2](https://github.com/bitqate/cli/commit/eca73a2ee528e6862052a05e3bf2f782c3646253))
* **servers:** use the linked server for schedules, commands and kept backups ([2e6c517](https://github.com/bitqate/cli/commit/2e6c517be25c57629af4d82952ca42ab8e1bb78b))

## [0.11.0](https://github.com/bitqate/cli/compare/v0.10.2...v0.11.0) (2026-12-20)


### Features

* act on the linked server or BITQATE_SERVER when none is named ([b28fcd2](https://github.com/bitqate/cli/commit/b28fcd27a6880a96c91dda52353ee76a7359eb9b))
* add link, status, ls, env and top-level logs, ssh, restart and up ([55e9224](https://github.com/bitqate/cli/commit/55e922422bc91ffe3a5f72dbbc467949abe09e4a))


### Bug Fixes

* **help:** list version flag and section every servers command ([81de892](https://github.com/bitqate/cli/commit/81de892d2c2b226f37f249d48d4a5ba96ddcf6f0))
* **servers:** add env vars without dropping the existing ones ([0d17afb](https://github.com/bitqate/cli/commit/0d17afbcf3e12ff409f4f7e1a8e3755865bba92e))
* **ssh:** pass arguments after -- through to ssh ([fb2f85c](https://github.com/bitqate/cli/commit/fb2f85c682efa4093e82d6abe24eaf771dcb3968))


### Performance Improvements

* **compose:** wait for database ports in parallel ([e9886db](https://github.com/bitqate/cli/commit/e9886db21a4d2f2510bf99226ef28f192b1ae1a3))
* enable the Node compile cache ([9fbe4cd](https://github.com/bitqate/cli/commit/9fbe4cdb88fd1f171519269ebe504a6e54299d66))

## [0.10.2](https://github.com/bitqate/cli/compare/v0.10.1...v0.10.2) (2026-12-15)


### Miscellaneous Chores

* release 0.10.2 ([5e5ec43](https://github.com/bitqate/cli/commit/5e5ec43a42d3ca480187865411caff5ea8261292))

## [0.10.1](https://github.com/bitqate/cli/compare/v0.10.0...v0.10.1) (2026-12-15)


### Miscellaneous Chores

* release 0.10.1 ([74f1b59](https://github.com/bitqate/cli/commit/74f1b5953a32479f22807e97a21bd3e47733a0d1))

## [0.10.0](https://github.com/bitqate/cli/compare/v0.9.0...v0.10.0) (2026-12-15)


### Features

* **cli:** print the version with -v ([f56de20](https://github.com/bitqate/cli/commit/f56de208500f803c361ca0c26fbb2c70cf062288))
* **create:** add --no-auto-renew now that renewal is the default ([131c0dd](https://github.com/bitqate/cli/commit/131c0dd5a10cea6e73f351018d8ae41e5ca72746))
* **server:** default the image tag to one the repository publishes ([2373e67](https://github.com/bitqate/cli/commit/2373e6782908e6da707d5e72f0ae9456f97a964b))
