# Changelog

## [0.92.1](https://github.com/akariworks-dev/regpick/compare/v0.92.0...v0.92.1) (2026-12-17)

### Code Refactoring

* **alpha:** retire legacy configuration and consumer contracts ([7d02468](https://github.com/akariworks-dev/regpick/commit/7d02468201efce5ccf18dd89579c2dd611b80291))

## [0.92.0](https://github.com/akariworks-dev/regpick/compare/v0.91.8...v0.92.0) (2026-12-17)

### Features

* **state:** require v5 lockfiles for project reads and recovery ([b075d48](https://github.com/akariworks-dev/regpick/commit/b075d4861b140d4e4e03dc482835866d2b2b2d64))

## [0.91.8](https://github.com/akariworks-dev/regpick/compare/v0.91.7...v0.91.8) (2026-12-17)

### Code Refactoring

* **application:** bind package execution to consent before writing ([936513e](https://github.com/akariworks-dev/regpick/commit/936513e5da34a3487a759c226e58222aa8415cf4))

## [0.91.7](https://github.com/akariworks-dev/regpick/compare/v0.91.6...v0.91.7) (2026-12-17)

### Code Refactoring

* **transactions:** verify recovery state between rollback phases ([4ce04ab](https://github.com/akariworks-dev/regpick/commit/4ce04abe456ea06cc08709166841860cfc5c37b7))

## [0.91.6](https://github.com/akariworks-dev/regpick/compare/v0.91.5...v0.91.6) (2026-12-17)

### Code Refactoring

* **review:** validate project evidence once and check file counts ([fdbc4dc](https://github.com/akariworks-dev/regpick/commit/fdbc4dcd54b636e92e21cdedd7799aecd48ce6dc))

## [0.91.5](https://github.com/akariworks-dev/regpick/compare/v0.91.4...v0.91.5) (2026-12-17)

### Code Refactoring

* **cli:** share option rules and isolate project plan rendering ([7c01266](https://github.com/akariworks-dev/regpick/commit/7c012662e7cfc7596bb1f6578741acf57060d966))

## [0.91.4](https://github.com/akariworks-dev/regpick/compare/v0.91.3...v0.91.4) (2026-12-17)

### Code Refactoring

* **runtime:** share project reads and finalize interrupted CLI writes ([01c804d](https://github.com/akariworks-dev/regpick/commit/01c804d9008508a5c891118aea4eb1ff8f943cee))

## [0.91.3](https://github.com/akariworks-dev/regpick/compare/v0.91.2...v0.91.3) (2026-12-17)

### Code Refactoring

* **effect:** unify registry reads and guard writes during cancellation ([5f7c1ae](https://github.com/akariworks-dev/regpick/commit/5f7c1ae8cc6b5b87541f11818b11c382ad9fb426))

## [0.91.2](https://github.com/akariworks-dev/regpick/compare/v0.91.1...v0.91.2) (2026-12-17)

### Bug Fixes

* **transactions:** validate rollback targets and guard journal revisions ([a8198fc](https://github.com/akariworks-dev/regpick/commit/a8198fce1715809a7377e374bd93f106192ffdca))

## [0.91.1](https://github.com/akariworks-dev/regpick/compare/v0.91.0...v0.91.1) (2026-12-16)

### Code Refactoring

* **project:** share add planning and update conflict review across CLI and SDK ([b313f32](https://github.com/akariworks-dev/regpick/commit/b313f327b81c4059f5b3a35702c10facdde9fc46))

## [0.91.0](https://github.com/akariworks-dev/regpick/compare/v0.90.0...v0.91.0) (2026-12-16)

### Features

* **application:** coordinate CLI and SDK writes in a shared transaction session ([8b53fc1](https://github.com/akariworks-dev/regpick/commit/8b53fc19f15589cfde64ec4b21a4fd35616f8a2b))

### Code Refactoring

* **engine:** share claim indexing and separate configuration loading from registry setup ([306d32d](https://github.com/akariworks-dev/regpick/commit/306d32d570e2b32511e1dcbb2510baa33e58d7cf))
* **state:** isolate disk schemas from installed components and planning ([52829d3](https://github.com/akariworks-dev/regpick/commit/52829d3062805d849c929fec6b5fc954027d6a91))

## [0.90.0](https://github.com/akariworks-dev/regpick/compare/v0.89.0...v0.90.0) (2026-12-16)

### Features

* **tooling:** audit internal exports and consolidate release tooling dependencies ([08b29da](https://github.com/akariworks-dev/regpick/commit/08b29da74d6169b1ff8e4fd721aa7d2f915d1800))

### Bug Fixes

* **release:** validate sequential publications and stop on divergent history ([864555b](https://github.com/akariworks-dev/regpick/commit/864555bde39ebefc10b76f24e2d77a53a8f7c9ce))

### Documentation

* align installation and migration guides with 0.89.0 ([1de9976](https://github.com/akariworks-dev/regpick/commit/1de997602d7a219a0270deb8687ca367609d18be))

## [0.89.0](https://github.com/akariworks-dev/regpick/compare/v0.88.0...v0.89.0) (2026-12-16)

### Features

* **config:** require one explicit config per directory and guard init writes ([1efa7da](https://github.com/akariworks-dev/regpick/commit/1efa7da069e164c2c32f6bd0ebbfc0544328c8e7))

## [0.88.0](https://github.com/akariworks-dev/regpick/compare/v0.87.0...v0.88.0) (2026-12-16)

### Features

* **cli:** retire --components and reject ambiguous option values ([be3d5b6](https://github.com/akariworks-dev/regpick/commit/be3d5b68cd5bbfce085d3ab678e50fe6fd81a568))

## [0.87.0](https://github.com/akariworks-dev/regpick/compare/v0.86.0...v0.87.0) (2026-12-16)

### Features

* **cli:** centralize exit decisions and verify reader parity ([9637e3d](https://github.com/akariworks-dev/regpick/commit/9637e3d37e9cab6420a2796d06ea5179678ba049))

## [0.86.0](https://github.com/akariworks-dev/regpick/compare/v0.85.0...v0.86.0) (2026-12-16)

### Features

* **review:** require release evidence and reject ambiguous JSON settings ([225ca83](https://github.com/akariworks-dev/regpick/commit/225ca83020cefba8200ce7d173c9a27a889ec36e))

## [0.85.0](https://github.com/akariworks-dev/regpick/compare/v0.84.0...v0.85.0) (2026-12-16)

### Features

* **planning:** verify retained dependencies and reject ambiguous component owners ([3e65e2a](https://github.com/akariworks-dev/regpick/commit/3e65e2a05d8cd08b5b4d7fea9506078225a9d70a))

## [0.84.0](https://github.com/akariworks-dev/regpick/compare/v0.83.0...v0.84.0) (2026-12-16)

### Features

* **recovery:** require complete transaction journals and retire workflow markers ([664b367](https://github.com/akariworks-dev/regpick/commit/664b367431efa3714a99f8adda71a4714cc56cd4))

## [0.83.0](https://github.com/akariworks-dev/regpick/compare/v0.82.0...v0.83.0) (2026-12-16)

### Features

* **state:** require lockfile v3 or newer and retire v2 recovery markers ([431aa16](https://github.com/akariworks-dev/regpick/commit/431aa16ac80f38340629620ef8c0f3f110edd4bf))

## [0.82.0](https://github.com/akariworks-dev/regpick/compare/v0.81.0...v0.82.0) (2026-12-16)

### Features

* **state:** reject ambiguous component ownership before planning ([7c6f03f](https://github.com/akariworks-dev/regpick/commit/7c6f03fab4c09b338c85a8bd0d745be405735a3d))

## [0.81.0](https://github.com/akariworks-dev/regpick/compare/v0.80.0...v0.81.0) (2026-12-16)

### Features

* **plugins:** retire unversioned hooks and bind custom managers to approvals ([72b3e11](https://github.com/akariworks-dev/regpick/commit/72b3e11f8da0ced4975d84f787541abe9e0a8f0c))

## [0.80.0](https://github.com/akariworks-dev/regpick/compare/v0.79.0...v0.80.0) (2026-12-16)

### Features

* **state:** separate project state from v5 writes and verify recovery transactions ([fea84a3](https://github.com/akariworks-dev/regpick/commit/fea84a33a5533a55c6508209470fbb4e9105d5ca))

### Bug Fixes

* **benchmark:** verify approval digests per CLI and compare plan contents ([63d2109](https://github.com/akariworks-dev/regpick/commit/63d210932cf81dde8edefdc1390cc931adfb6b1f))

## [0.79.0](https://github.com/akariworks-dev/regpick/compare/v0.78.0...v0.79.0) (2026-12-16)

### Features

* **audit:** inventory foundations and measure lockfile and plugin cutoffs ([f4df2f8](https://github.com/akariworks-dev/regpick/commit/f4df2f86974eab2e3ec2a2ac41fe59512a203f25))

### Documentation

* publish 0.78.0 rollout and migration instructions ([2898779](https://github.com/akariworks-dev/regpick/commit/28987798d96c8c9ece6d53408b62af9e5b62afd9))

## [0.78.0](https://github.com/akariworks-dev/regpick/compare/v0.77.0...v0.78.0) (2026-12-15)

### Features

* **docs:** add a production rollout guide and executable migration and CI checks ([8717594](https://github.com/akariworks-dev/regpick/commit/871759457bec220ff81cce2d7041313b9c84245b))

### Documentation

* publish 0.77.0 guides and Linux benchmark results ([0979658](https://github.com/akariworks-dev/regpick/commit/0979658d5f20a0aefc4295879e4c4f095b660a15))

## [0.77.0](https://github.com/akariworks-dev/regpick/compare/v0.76.0...v0.77.0) (2026-12-15)

### Features

* **benchmarks:** compare workspace merges, TypeScript checks and peak memory ([7890cde](https://github.com/akariworks-dev/regpick/commit/7890cde607ede62b7aae2611d9d47f6357cca588))

### Documentation

* publish Regpick 0.76.0 guides and test the command index and shared tokens ([78429bc](https://github.com/akariworks-dev/regpick/commit/78429bcbe8e47f97e08fe0a473611225f7694225))

### Code Refactoring

* remove unused shadcn example transform and its module rule ([407077d](https://github.com/akariworks-dev/regpick/commit/407077d77c3d311a1f03f86f521a0346e07882c9))

### Performance Improvements

* reuse path calculations and benchmark large registry updates ([ae8a7a2](https://github.com/akariworks-dev/regpick/commit/ae8a7a253caabdb036846f8adb516b795d360186))

## [0.76.0](https://github.com/akariworks-dev/regpick/compare/v0.75.0...v0.76.0) (2026-12-15)

### Features

* **plugin:** validate fixtures and verify plugin upgrades across three releases ([4376853](https://github.com/akariworks-dev/regpick/commit/4376853c7833ab260ac6b3c1d00d9e469d34dfdd))

### Documentation

* update installation and changelog for Regpick 0.75.0 ([4647f27](https://github.com/akariworks-dev/regpick/commit/4647f27ceb3d0250b9da22882242cc950fd852c6))

## [0.75.0](https://github.com/akariworks-dev/regpick/compare/v0.74.0...v0.75.0) (2026-12-15)

### Features

* **audit:** check root module boundaries and public contracts against 0.72.0 ([741522d](https://github.com/akariworks-dev/regpick/commit/741522de956c2006695a411350ef217e6a13d87f))

### Documentation

* update installation and changelog for Regpick 0.74.0 ([1f996c7](https://github.com/akariworks-dev/regpick/commit/1f996c79723e2a3a2e0527ee80cf93edce187927))

## [0.74.0](https://github.com/akariworks-dev/regpick/compare/v0.73.0...v0.74.0) (2026-12-15)

### Features

* **shadcn:** resolve inherited project aliases for Git tracking and reviewed updates ([1a3d495](https://github.com/akariworks-dev/regpick/commit/1a3d495ccbe12fb7f1b3efb03ddd3d80e111fbf0))

### Documentation

* update installation and changelog for Regpick 0.73.0 ([0f7157d](https://github.com/akariworks-dev/regpick/commit/0f7157d7005cae4d646c87e10b8ad83ad4270311))

## [0.73.0](https://github.com/akariworks-dev/regpick/compare/v0.72.0...v0.73.0) (2026-12-15)

### Features

* **lockfile:** preserve CSS and JSON annotations across resource migrations ([5905070](https://github.com/akariworks-dev/regpick/commit/590507075e282aadfed6025795c1a287c40dcc9d))

### Documentation

* explain byte-for-byte lockfile recovery in Regpick 0.72.0 ([0417e3f](https://github.com/akariworks-dev/regpick/commit/0417e3f3a431cac197c0aac63fb1c7a5edb2b24a))

## [0.72.0](https://github.com/akariworks-dev/regpick/compare/v0.71.0...v0.72.0) (2026-12-15)

### Features

* **recovery:** verify and restore original lockfile bytes after interrupted writes ([e0b0482](https://github.com/akariworks-dev/regpick/commit/e0b0482f7ae447a5dec532c9f14065c305a2efdf))

### Documentation

* explain CSS and portable base diagnostics in Regpick 0.71.0 ([b5c9d92](https://github.com/akariworks-dev/regpick/commit/b5c9d920b097475610f3aab3f64c13d752685a8d))

## [0.71.0](https://github.com/akariworks-dev/regpick/compare/v0.70.0...v0.71.0) (2026-12-15)

### Features

* **cli:** diagnose CSS targets and extra portable bases after application pilots ([47b6069](https://github.com/akariworks-dev/regpick/commit/47b606903dec466ffcaa09ac2903619d575384b8))

### Documentation

* describe review diagnostics and project aliases in Regpick 0.70.0 ([ff9656c](https://github.com/akariworks-dev/regpick/commit/ff9656c1e01988147241c9635afaf7e06341b1a4))

## [0.70.0](https://github.com/akariworks-dev/regpick/compare/v0.69.0...v0.70.0) (2026-12-15)

### Features

* **cli:** diagnose incomplete reviews and test the consumer lifecycle ([efa8ad9](https://github.com/akariworks-dev/regpick/commit/efa8ad990fa9398b3d870ddf48791f7c750063e2))

### Bug Fixes

* share project paths across aliases for recovery, cache and registry selection ([aecd7b3](https://github.com/akariworks-dev/regpick/commit/aecd7b3ead298e5a870a916c01b6b0d2e4d3f831))

### Documentation

* introduce shell completion in Regpick 0.69.0 ([2ba8540](https://github.com/akariworks-dev/regpick/commit/2ba8540bf3d6e896629d68c8b6d0df3500f4745f))

## [0.69.0](https://github.com/akariworks-dev/regpick/compare/v0.68.0...v0.69.0) (2026-12-15)

### Features

* **cli:** add Bash and Zsh completion and command typo hints ([4b9e135](https://github.com/akariworks-dev/regpick/commit/4b9e135d468861ac40f3b3877e9178c1512ad9ec))

### Documentation

* explain multi-project review in Regpick 0.68.0 ([faf7bd3](https://github.com/akariworks-dev/regpick/commit/faf7bd3a2cbf1e945461a97235d1074b8c4b79bd))
* shorten the Regpick README and preserve CLI and contributor guides ([#23](https://github.com/akariworks-dev/regpick/issues/23)) ([20c0f6f](https://github.com/akariworks-dev/regpick/commit/20c0f6fa80f4c20f107fb41cba27bcee981fa55c))

## [0.68.0](https://github.com/akariworks-dev/regpick/compare/v0.67.0...v0.68.0) (2026-12-14)

### Features

* **cli:** review candidate readiness across applications ([7766caf](https://github.com/akariworks-dev/regpick/commit/7766caf056bab297427833c33f056361d9e454a3))

### Documentation

* introduce registry and plugin starters in Regpick 0.67.0 ([7b57f17](https://github.com/akariworks-dev/regpick/commit/7b57f1751478031fad179c9ff20dd14467c6e862))
* refresh the Regpick README and skip CLI releases for README and banner edits ([#21](https://github.com/akariworks-dev/regpick/issues/21)) ([9919131](https://github.com/akariworks-dev/regpick/commit/991913190dba313a74c058bc8c855d7d409c9bfa))

## [0.67.0](https://github.com/akariworks-dev/regpick/compare/v0.66.0...v0.67.0) (2026-12-14)

### Features

* **cli:** create registry and plugin projects with tested starter templates ([cf7608c](https://github.com/akariworks-dev/regpick/commit/cf7608c823306179fbcf90b5efe77eb75d1c16d0))

### Documentation

* demonstrate settings and registry aliases with Regpick 0.66.0 ([9f72ba7](https://github.com/akariworks-dev/regpick/commit/9f72ba7d15fe01b71aa9acd13568f7c18006c523))

## [0.66.0](https://github.com/akariworks-dev/regpick/compare/v0.65.0...v0.66.0) (2026-12-14)

### Features

* **cli:** manage project settings and registry aliases from the terminal ([a9c8c4d](https://github.com/akariworks-dev/regpick/commit/a9c8c4d605f34d9b2eea706aff53e41c2da98575))

### Documentation

* explain shared value review in Regpick 0.65.0 ([58f2d65](https://github.com/akariworks-dev/regpick/commit/58f2d65a1622c448414b10363875f5451ff5bfc1))

## [0.65.0](https://github.com/akariworks-dev/regpick/compare/v0.64.0...v0.65.0) (2026-12-14)

### Features

* **cli:** resolve shared CSS and JSON conflicts in guided updates ([55001f5](https://github.com/akariworks-dev/regpick/commit/55001f52ea85dc7d28cb9b84dfa4f7c7b4b41b6b))

### Documentation

* explain interactive updates in Regpick 0.64.0 ([04c94cc](https://github.com/akariworks-dev/regpick/commit/04c94cc7af22679512a076d813deb64ac369594e))

## [0.64.0](https://github.com/akariworks-dev/regpick/compare/v0.63.0...v0.64.0) (2026-12-14)

### Features

* **cli:** guide interactive updates through merge review and approval ([1ae3541](https://github.com/akariworks-dev/regpick/commit/1ae3541af986db99d1153a29d2067662c8190ec3))

### Documentation

* guide existing projects through tracking with Regpick 0.63.0 ([cd3c014](https://github.com/akariworks-dev/regpick/commit/cd3c014dadab237757216b2546b96944aa6bbffe))

## [0.63.0](https://github.com/akariworks-dev/regpick/compare/v0.62.0...v0.63.0) (2026-12-14)

### Features

* **cli:** guide tracking with local shadcn discovery and Git history ([52a147e](https://github.com/akariworks-dev/regpick/commit/52a147eb043fb4e2505169d0e8e1ffa4ef060579))

### Documentation

* explain automatic originals and pin npm release 0.62.0 ([ddb3381](https://github.com/akariworks-dev/regpick/commit/ddb3381b170c12183cf0f3b433f999b650930402))

## [0.62.0](https://github.com/akariworks-dev/regpick/compare/v0.61.0...v0.62.0) (2026-12-14)

### Features

* **cli:** save interactive install originals and clean HTTP cache separately ([516401f](https://github.com/akariworks-dev/regpick/commit/516401fead8d5d2bc4dbed527d167d14e20f4868))

### Documentation

* introduce interactive onboarding and mirror Regpick 0.61.0 ([ce71795](https://github.com/akariworks-dev/regpick/commit/ce717956a8ff2b66a85f23373980215d68779d01))

### Chores

* use npm releases for documentation and compatibility checks ([03c09d6](https://github.com/akariworks-dev/regpick/commit/03c09d683a54add31a71d1608658e67297f86a45))

## [0.61.0](https://github.com/akariworks-dev/regpick/compare/v0.60.0...v0.61.0) (2026-12-14)

### Features

* **cli:** guide interactive setup and demonstrate offline updates ([3fdc954](https://github.com/akariworks-dev/regpick/commit/3fdc954796088d8df0bfae92ba7472723632eb3e))

### Documentation

* link the API audit and mirror Regpick 0.60.0 ([78e9c17](https://github.com/akariworks-dev/regpick/commit/78e9c17029165315816335ce9562bbc8a0be6eb6))

## [0.60.0](https://github.com/akariworks-dev/regpick/compare/v0.59.0...v0.60.0) (2026-12-14)

### Features

* **sdk:** expose named options and audit public contracts against 0.59.0 ([1ab7657](https://github.com/akariworks-dev/regpick/commit/1ab7657644cb261c842740ec928866ebe9492025))

### Documentation

* publish large registry measurements and mirror Regpick 0.59.0 ([6e6370a](https://github.com/akariworks-dev/regpick/commit/6e6370aa987034227833d5886d2dac4af122bd46))

## [0.59.0](https://github.com/akariworks-dev/regpick/compare/v0.58.0...v0.59.0) (2026-12-14)

### Features

* **benchmark:** compare local registry results and timings across CLI versions ([7c33ce7](https://github.com/akariworks-dev/regpick/commit/7c33ce74af18c3b904ca087d2c5a88418949bf6d))

### Documentation

* introduce guided previews and mirror Regpick 0.58.0 ([9a863e9](https://github.com/akariworks-dev/regpick/commit/9a863e99c001c4eaf537bec37faf2e76cc5d51b0))

### Performance Improvements

* **planning:** inspect and hash project files in bounded batches ([5c48ef8](https://github.com/akariworks-dev/regpick/commit/5c48ef8f6de3e4b56310674798c74e23de1e8544))

## [0.58.0](https://github.com/akariworks-dev/regpick/compare/v0.57.0...v0.58.0) (2026-12-14)

### Features

* **cli:** guide first-time users and preview changes with one command ([ab999b7](https://github.com/akariworks-dev/regpick/commit/ab999b737cbfed12ead32bd592fa642c5d60da07))

### Documentation

* fix Reserve Worker link validation and mirror Regpick 0.57.0 ([b45987e](https://github.com/akariworks-dev/regpick/commit/b45987e28dce95b642c1811e5db1f763cbdba950))

## [0.57.0](https://github.com/akariworks-dev/regpick/compare/v0.56.0...v0.57.0) (2026-12-14)

### Features

* **plugin:** test resource declarations together and report registry conflicts ([b8c6225](https://github.com/akariworks-dev/regpick/commit/b8c622506a7f244712cb5c763b41cd76f473dc0a))

### Documentation

* link Regpick 0.56.0 and mirror the verified npm archive ([42a79ee](https://github.com/akariworks-dev/regpick/commit/42a79eede0ef07d8af82c4f2b137d926e8e8e1f1))

## [0.56.0](https://github.com/akariworks-dev/regpick/compare/v0.55.0...v0.56.0) (2026-12-14)

### Features

* **css:** support motion tokens alongside Tailwind theme keyframes ([d2066e3](https://github.com/akariworks-dev/regpick/commit/d2066e3145d1de8b67cdab49790eed11987c1391))

### Documentation

* link Regpick 0.55.0 and mirror the verified npm archive ([1120694](https://github.com/akariworks-dev/regpick/commit/11206942d01528f77d12db038f1e2831ca51adff))

## [0.55.0](https://github.com/akariworks-dev/regpick/compare/v0.54.0...v0.55.0) (2026-12-14)

### Features

* **review:** share conflict report types and distinguish package owners across registries ([c6a9f26](https://github.com/akariworks-dev/regpick/commit/c6a9f262b9da7546c5d9fc1cb7f4c4ea8db5a33f))

### Documentation

* link Regpick 0.54.0 and mirror the verified npm archive ([244740b](https://github.com/akariworks-dev/regpick/commit/244740b95d8ef1a1afa3de5770896993fbae2700))

## [0.54.0](https://github.com/akariworks-dev/regpick/compare/v0.53.0...v0.54.0) (2026-12-14)

### Features

* **cli:** review and resolve selected update files together ([9b8e933](https://github.com/akariworks-dev/regpick/commit/9b8e933638dfdf4654c950699b72a77d27dc4fc7))

### Documentation

* explain interactive group review in updates ([318631f](https://github.com/akariworks-dev/regpick/commit/318631f602dce4436fb9fa4d2f0d52997a25cba7))
* link Regpick 0.53.0 and mirror the verified npm archive ([bd27a86](https://github.com/akariworks-dev/regpick/commit/bd27a867904128dda0155ff313d117cc0626e882))
* mark group review available from 0.54.0 ([46c5011](https://github.com/akariworks-dev/regpick/commit/46c5011520dd1126f9bed9143b5107fb61f9cf12))

## [0.53.0](https://github.com/akariworks-dev/regpick/compare/v0.52.0...v0.53.0) (2026-12-14)

### Features

* **cli:** report add and update conflicts for local review and CI ([63f0339](https://github.com/akariworks-dev/regpick/commit/63f03394961201a3231fd79cbce88584b96ca415))

### Documentation

* link Regpick 0.52.0 and mirror the verified npm archive ([d3d78b4](https://github.com/akariworks-dev/regpick/commit/d3d78b43df0666944d81895022dce4583578467d))
* prepare the 0.53.0 conflict reporting guide ([232a78d](https://github.com/akariworks-dev/regpick/commit/232a78df61da8e2ab4413931c662df5e1e1dd363))

## [0.52.0](https://github.com/akariworks-dev/regpick/compare/v0.51.0...v0.52.0) (2026-12-14)

### Features

* review resource conflicts together and group file decisions ([7042b3f](https://github.com/akariworks-dev/regpick/commit/7042b3f7ed414f6a39587af652d6dfafa4984f0a))

### Documentation

* link Regpick 0.51.0 and mirror the verified npm archive ([d265caf](https://github.com/akariworks-dev/regpick/commit/d265caf7b52d4b5ba4d72cd448e66701b69cfe23))
* prepare the 0.52.0 resource conflict guide ([cad6e6d](https://github.com/akariworks-dev/regpick/commit/cad6e6d9e380b4d72ea828203956a66a4437f4e8))

## [0.51.0](https://github.com/akariworks-dev/regpick/compare/v0.50.0...v0.51.0) (2026-12-14)

### Features

* support base-layer CSS variables and explain update conflicts ([7ff42dd](https://github.com/akariworks-dev/regpick/commit/7ff42dd1348132f0617d04f3983d2c311d3e96d0))

### Documentation

* link Regpick 0.50.0 and mirror the verified npm archive ([49ce65a](https://github.com/akariworks-dev/regpick/commit/49ce65a58ce6047ec75e3a542562baddd84162ab))
* prepare the 0.51.0 CSS and conflict guide ([3725dca](https://github.com/akariworks-dev/regpick/commit/3725dca337117e6537ea2c0c93ac823b35c7319e))

## [0.50.0](https://github.com/akariworks-dev/regpick/compare/v0.49.0...v0.50.0) (2026-12-14)

### Features

* **review:** evaluate readiness independently and limit CI tables ([da65998](https://github.com/akariworks-dev/regpick/commit/da65998a74c9de6d3122ee2c3517597a510c539a))

### Documentation

* link Regpick 0.49.0 and mirror the verified npm archive ([de891bb](https://github.com/akariworks-dev/regpick/commit/de891bb16b47fd369671f993f83dfb922aa70233))
* prepare the 0.50.0 CI reporting guide ([5a73dd3](https://github.com/akariworks-dev/regpick/commit/5a73dd3ab244d7e4468be19aeeafd031cc6f66d9))

## [0.49.0](https://github.com/akariworks-dev/regpick/compare/v0.48.0...v0.49.0) (2026-12-14)

### Features

* **review:** assess candidate readiness across applications ([9b034aa](https://github.com/akariworks-dev/regpick/commit/9b034aae45897334dd466b7435e59d34f75ac7dd))

### Documentation

* link Regpick 0.48.0 and mirror the verified npm archive ([0ab9952](https://github.com/akariworks-dev/regpick/commit/0ab9952dbddbfaab5fa0ec931d2c34538214f818))
* prepare the 0.49.0 candidate readiness guide ([7d2f327](https://github.com/akariworks-dev/regpick/commit/7d2f3275fb4b118c61e6da89d2ddd32ec98feffb))

## [0.48.0](https://github.com/akariworks-dev/regpick/compare/v0.47.0...v0.48.0) (2026-12-13)

### Features

* report local merge bases and verify portable originals against Git HEAD ([d91aeec](https://github.com/akariworks-dev/regpick/commit/d91aeecf528012388e99df2888662cfd4f67391d))

### Documentation

* link Regpick 0.47.0 and mirror the verified npm archive ([9ce2457](https://github.com/akariworks-dev/regpick/commit/9ce24571aa32d112b700a10965f43ed83275f5f8))
* prepare the 0.48.0 merge base guide ([67e4dae](https://github.com/akariworks-dev/regpick/commit/67e4daede40992696a0b5ad7d582ce1ae7b02d00))

## [0.47.0](https://github.com/akariworks-dev/regpick/compare/v0.46.0...v0.47.0) (2026-12-13)

### Features

* check proposed TypeScript changes in memory ([01e08f8](https://github.com/akariworks-dev/regpick/commit/01e08f8663af391d45404830e11c07582f394a82))

### Documentation

* link Regpick 0.46.0 and mirror the verified npm archive ([5b95fda](https://github.com/akariworks-dev/regpick/commit/5b95fdabab95962d719b5bf228e2e6ba25271318))
* prepare the 0.47.0 typecheck guide ([bc378d4](https://github.com/akariworks-dev/regpick/commit/bc378d44198193cd72862712380a45132338f25a))

## [0.46.0](https://github.com/akariworks-dev/regpick/compare/v0.45.1...v0.46.0) (2026-12-13)

### Features

* infer sibling dependencies and verify local imports before writes ([5bb5de2](https://github.com/akariworks-dev/regpick/commit/5bb5de20a9c2b8c7bc3e0e287e9b8b05608516f1))

### Documentation

* link Regpick 0.45.1 and mirror the verified npm archive ([af2d1a4](https://github.com/akariworks-dev/regpick/commit/af2d1a450c42e2c51670cf957bea5fb739f555dd))

## [0.45.1](https://github.com/akariworks-dev/regpick/compare/v0.45.0...v0.45.1) (2026-12-13)

### Bug Fixes

* identify AKARI Works as the npm author and refresh Regpick install instructions ([4c3be90](https://github.com/akariworks-dev/regpick/commit/4c3be901af7f1cd70dac13fd72fbf48c97a950ae))

### Documentation

* add keyboard-accessible Akari product switcher and align headers ([19b023c](https://github.com/akariworks-dev/regpick/commit/19b023c718dd993e9ed9358802b7a7fe32580d41))
* link directly to the AKARI product roots ([4a11b0d](https://github.com/akariworks-dev/regpick/commit/4a11b0d859698c1c61f12384679d9c6e12ef6741))
* link the verified Regpick 0.45.0 release and archive [skip actions] ([fd7225f](https://github.com/akariworks-dev/regpick/commit/fd7225ff2fc791b0a267a3c0ed5277936e8ae3a1))
* mount regpick documentation under /regpick/docs/ on Cloudflare Workers ([93b548d](https://github.com/akariworks-dev/regpick/commit/93b548d5f4a697df005b0eaa20777285a440027c))
* point package and README to Akari Works [skip actions] ([f365415](https://github.com/akariworks-dev/regpick/commit/f3654153665a29da958d8a48a6f7321a1f2c7f60))
* supply AKARI navigation and retire standalone Worker route declarations ([5d18427](https://github.com/akariworks-dev/regpick/commit/5d18427e2b4921b66f1685ebf498894c0f84bce9))

## [0.45.0](https://github.com/akariworks-dev/regpick/compare/v0.44.0...v0.45.0) (2026-12-13)

### Features

* **cli:** explain update origins and simplify command help ([e6b0d34](https://github.com/akariworks-dev/regpick/commit/e6b0d3488c642d6ecc927812e623c8994cf1ff91))
* **engine:** enforce unique physical targets and manage Tailwind v4 theme tokens ([2614629](https://github.com/akariworks-dev/regpick/commit/2614629bb90a7013539d5d120ae1eb4e3952e87a))
* **plugin:** test sources, transforms and declarative resources with fixtures ([6c03ea9](https://github.com/akariworks-dev/regpick/commit/6c03ea94bd5e43945a80f20232ee3dbcaba1a38b))
* **review:** trace plugin usage and compare redacted revisions across projects ([9a815b4](https://github.com/akariworks-dev/regpick/commit/9a815b404ef2f4faa0fa17f6e9b857ea8e85263f))

### Bug Fixes

* **api:** keep update provenance opt-in for v1 consumers ([07e6e34](https://github.com/akariworks-dev/regpick/commit/07e6e34fba4b267a187900080290c6f18809760f))
* **engine:** identify the existing owner before checking duplicate claims ([ccec751](https://github.com/akariworks-dev/regpick/commit/ccec7510917b68759d35b763f1e3e84ea2c4adb0))
* **review:** verify registry coverage and compare shared revisions consistently ([9932832](https://github.com/akariworks-dev/regpick/commit/9932832be777b791542765957e7920a6b6409b4d))

### Documentation

* prepare 0.45.0 upgrade notes and preview examples ([c0348d8](https://github.com/akariworks-dev/regpick/commit/c0348d8777ecc5ee9e59a2655160ee80a08b60b9))

### Code Refactoring

* **cli:** share preview flags across validation and help ([8c22bdf](https://github.com/akariworks-dev/regpick/commit/8c22bdfd7aed13501840f6de50729f111be21dc6))
* **engine:** remove reverse imports and align read-only install plans ([9db5afd](https://github.com/akariworks-dev/regpick/commit/9db5afd196128e2392ec22bef8e31c4b7a5e00ad))

### Tests

* check installed exports and measure overlapping HTTP reads on demand ([6d78727](https://github.com/akariworks-dev/regpick/commit/6d787279fcc0d6dbc6b843d89b6c2fe90698af12))

### Upgrading from 0.44.0 to 0.45.0

Regpick 0.45.0 adds a way to trace an update from its registry through the plugins that produced each change. The minimum runtime remains Node.js 22.13.0.

- Run `regpick update --explain` to see current and pending components, plugin versions and targets. Combine it with `--diff` to inspect edits. All preview flags prevent writes, including when you pass `--yes`.
- Compare plugin versions across applications with `summarizeProvenance` and `comparePluginVersions` from `regpick/review`. Keep raw previews private. The [two-project example](examples/pilot/plugin-review.mjs) shows how a version change affects approvals.
- Manage shadcn `cssVars.theme` in a single Tailwind v4 `@theme` or `@theme inline` block. Supported values include restricted forms of `color-mix()` and `light-dark()`.
- Exercise trusted plugins with `testSource`, `testTransform` and `testResource` from `regpick/plugin`. The [fixtures](examples/plugin-contracts.mjs) run each plugin twice.
- If a plan reports conflicting owners, check for duplicate file entries and different paths resolving to the same physical target. Correct the registry or target mapping before retrying.

**Upgrade order.** Back up local edits, the lockfile and any portable bases. Upgrade all contributors and CI before enabling theme tokens or the new color functions. Regpick 0.44.0 cannot read those claims. Keep the existing lockfile and regenerate plans before approval.

**JSON consumers.** Default update previews omit plugin metadata. Use the matching result schema and types for `--explain --json` and `@theme`. Code that handles every CSS selector explicitly must handle `@theme` for both block forms. The plugin helpers and reports are experimental.

## [0.44.0](https://github.com/akariworks-dev/regpick/compare/v0.43.0...v0.44.0) (2026-12-13)

A native registry item can now declare a resource such as `acme:radius`. Each application decides how to map that token to a JSON property, a CSS variable or both.

- Register a trusted `defineResource` plugin from `regpick/plugin` and allow its targets with `install.jsonTargets` and `install.cssTargets`.
- Regpick checks the resolved values for conflicts, tracks shared ownership and preserves local edits. Changing the plugin version invalidates the affected approval.
- Resource definitions use experimental Plugin API v2. Existing sources and transforms continue to use v1.

Upgrade all consumers and CI jobs before adding `resources` to a registry. Versions through 0.43.0 can silently ignore this field. Plugins run with the permissions of your Node.js process.

[Example](https://github.com/akariworks-dev/regpick/tree/v0.44.0/examples/resource-plugin) · [Configuration](https://regpick.vercel.app/configuration_reference/#resource-definitions)

```bash
npm install --save-dev --save-exact regpick@0.44.0
npx regpick doctor
npx regpick update --diff
```

## [0.43.0](https://github.com/akariworks-dev/regpick/compare/v0.42.0...v0.43.0) (2026-12-13)

Regpick now uses explicit operations for setting and removing shared CSS and JSON values. A JSON `null` is a value. Removing the last requirement releases an unchanged property created by Regpick.

- The [resource contract tests](https://regpick.vercel.app/architecture/#resource-contract-tests) cover all four resource kinds and a single update that touches all of them. They verify approval, package consent, local edits and recovery after interruption.
- The packed consumer test checks that a shared JSON null survives until the last owner releases it, then verifies the original bytes.
- The public CLI, TypeScript entry points, approval format and lockfile versions are unchanged.

### Upgrading from 0.42.0

Keep your configuration and lockfile. Use Node.js 22.13.0 or later. Before enabling [JSON properties](https://regpick.vercel.app/registry_format/#shared-json-properties), upgrade all consumers and CI jobs to a version that supports lockfile v5.

```bash
npm install --save-dev --save-exact regpick@0.43.0
npx regpick doctor
npx regpick update --diff
```

## [0.42.0](https://github.com/akariworks-dev/regpick/compare/v0.41.0...v0.42.0) (2026-12-13)

Native Regpick registries can now request individual scalar properties in existing JSON data files. For example, two components can share `/theme/radius` in `tokens.json`. The application explicitly allows each file through `install.jsonTargets`.

- Review property changes with `--diff` and check for local edits with `doctor --json`. A conflicting incoming value stops the operation even with `--overwrite`.
- Regpick preserves matching pre-existing values and local edits. It removes an unchanged value it created when the last owner releases it.
- CSS and JSON share ownership rules. Each changed document has one checked write and one recovery backup. An unrelated edit invalidates an approved plan.

### Upgrading from 0.41.0

Upgrade the CLI for every contributor and CI job before enabling `jsonProperties`. Earlier versions ignore the manifest field and cannot read lockfile v5. Keep the existing lockfile. Regpick writes v5 only while a JSON claim exists. Projects without JSON claims keep the existing formats. Node.js 22.13.0 or later is required.

```bash
npm install --save-dev --save-exact regpick@0.42.0
npx regpick doctor
npx regpick update --diff
```

See the [shared JSON example](https://regpick.vercel.app/registry_format/#shared-json-properties) for target restrictions and supported pointers. This extension supports native manifests, strict JSON objects and existing parent objects. It does not extend the shadcn registry format.

## [0.41.0](https://github.com/akariworks-dev/regpick/compare/v0.40.0...v0.41.0) (2026-12-13)

Regpick now builds a single execution plan for file changes, shared CSS variables and package commands. Approving an update and applying it use the same operations. A file that needs no write still gets checked for changes before commit. Tracking can only check files and record metadata.

### Upgrading from 0.40.0

**Breaking change** — Regpick requires Node.js 22.13.0 or later. Upgrade Node.js in development and CI before installing this version. We recommend the latest patch of Node.js 24 LTS. Projects that still require Node.js 20 can pin Regpick 0.40.0 temporarily.

Keep your configuration and lockfile. The v2 update digest, CLI options and public TypeScript entry points are unchanged. The execution plan stays internal to the engine.

```bash
node --version
npm install --save-dev --save-exact regpick@0.41.0
npx regpick doctor
npx regpick update --diff
```

## [0.40.0](https://github.com/akariworks-dev/regpick/compare/v0.39.0...v0.40.0) (2026-12-13)

Regpick now checks file, CSS variable and package requirements against a single index of owners. When you update one component, requirements from components outside the selection still apply.

- The approval digest and the writer use the same planned file contents. A merge keeps the registry version as the base for future updates.
- An explicit removal checks that the original component still owns the file and that the file still matches the recorded hash. Local edits survive removal.
- Shared CSS variables retain their remaining owners. Dropping the last package requirement leaves the installed package in place.

### Upgrading from 0.39.0

Keep your configuration and lockfile. The CLI flags, public TypeScript entry points and lockfile formats are unchanged. The [resource handlers](https://regpick.vercel.app/architecture/#resource-handlers) are internal. Trusted sources and file transforms continue to use `regpick/plugin`.

```bash
npm install --save-dev --save-exact regpick@0.40.0
npx regpick doctor
npx regpick update --diff
```

## [0.39.0](https://github.com/akariworks-dev/regpick/compare/v0.38.0...v0.39.0) (2026-12-13)

Regpick can now maintain shared CSS variables across components from named shadcn registries. If two components use the same `--radius`, they share a declaration. Removing the last owner deletes it only if Regpick created it and the declaration still matches.

```bash
npm install --save-dev --save-exact regpick@0.39.0
npx regpick update --diff
npx regpick doctor
```

### Plan a change and control what gets written

- Use the experimental [project API](https://regpick.vercel.app/commands_stories/#plan-a-project-operation) to plan `add`, `update`, `track` and `remove`. Resolve file decisions, review the final plan and pass its reference to `openWriter` from `regpick/write` with explicit project and package permissions.
- Preview [shared CSS variables](https://regpick.vercel.app/commands_stories/#shared-css-variables) with `--diff`. The shadcn adapter supports a restricted set of `cssVars.light` and `cssVars.dark` values in existing top-level `:root` and `.dark` blocks. Conflicting requirements stop the plan. Arbitrary CSS rules and theme items remain unsupported.
- Use `evaluateRelease` from `regpick/review` to check approved external revisions for a single project or compare applications by profile. Render the report separately with `renderMarkdown`.
- Register trusted sources and file transforms with the experimental `regpick/plugin` entry point.

### Upgrading from 0.38.0

Keep your existing lockfile. Upgrade the CLI across the team and in CI before committing CSS variable requirements. Projects with these requirements use lockfile v4. Projects without them use v3 on the next write. Regenerate previously approved update plans using the new v2 digest. Refresh strict JSON validators for the additional preview fields and CSS diagnostics.

## [0.38.0](https://github.com/akariworks-dev/regpick/compare/v0.37.0...v0.38.0) (2026-12-13)

Two projects can pass `doctor` and need no updates while using different code for the same external component. Regpick can now catch that difference before a registry release.

### Compare external registry items

- `regpick update --registry @acme --candidate ./release.json --merge --check` shows external item codes and revisions. Use `--json` for qualified names and full SHA-256 values in `externalDependencies`, even when the result is `no_updates`.
- The check reuses the resolved graph. It includes transitive dependencies, handles unversioned items and ignores project aliases and local edits. A reached external item kept by `--exclude` is marked `retained`.
- Use `summarizeCandidate(updateResult, doctorResult)` from `regpick/review` and `reviewTable(rows, candidateId, { requireExternalRevisions: true })`. The [CI example](https://github.com/akariworks-dev/regpick/tree/v0.38.0/examples/ci#compare-external-revisions) flags differing shared revisions and retained items. Each app can check a different subset of the candidate.

### Upgrade from 0.37.0

Keep your lockfile. The candidate ID, live update plans and CLI exit codes are unchanged. Update the CLI, strict JSON validators, exporters and collector together. Candidate previews extend CLI schema version 1. The updated example requires version 3 summaries for a candidate. The existing `summarizeUpdate` and `summarizeProject` APIs still return versions 1 and 2.

## [0.37.0](https://github.com/akariworks-dev/regpick/compare/v0.36.0...v0.37.0) (2026-12-13)

Registry authors can now catch missing local imports before publishing and check the same build in multiple applications.

### Check each installation

- Run `regpick validate public/r --format shadcn --registry @acme` after `shadcn build`. Regpick checks each item with its declared local dependencies, identifies affected components and suggests a provider when there is a single match.
- Use `--select command,dialog` to check a subset and its dependencies. The JSON report includes the checked count, blocked items, external references and the candidate SHA-256 on success. Node.js clients can pass `format`, `registry` and `components` to `validate`.
- The offline check uses a conventional `src/` layout. External registries, custom aliases, installed packages and TypeScript still need a consumer check.

### Review one release across projects

- `regpick pack public/r release.json --format shadcn --registry @acme` repeats the checks and writes a deterministic, self-contained catalog for the selected namespace. A failed check leaves any previous candidate untouched.
- Run `regpick update --registry @acme --candidate ./release.json --merge --check --json` in each consumer. The new catalog records the expected namespace. Other registries still resolve in each project. The [two-project example](https://github.com/akariworks-dev/regpick/tree/v0.37.0/examples/ci#build-one-candidate-for-two-projects) shows why the same candidate can merge in one application and conflict in another.

### Upgrade from 0.36.0

Keep your existing lockfile. A single JSON file with `--format shadcn` still gets a schema check. `validate @acme`, ordinary `pack` and older inline candidates keep their existing behavior. The new build fields extend CLI JSON schema version 1.

## [0.36.0](https://github.com/akariworks-dev/regpick/compare/v0.35.0...v0.36.0) (2026-12-13)

Regpick 0.36.0 improves adoption of shadcn components and separates upstream changes from local project issues in CI.

### Track shadcn installations

- New `@shadcn` files keep imports from `"cn"` when an item declares that package. Existing lock records continue using their original import rules.
- With RSC disabled, `track --from <install-commit>` can verify an original that retained `"use client"`. Regpick matches the complete file against Git and remembers the choice per path. A working copy alone cannot select this alternative. Projects with custom transform plugins still require the regular transformed output.
- `track` reports which originals failed verification. For existing components it checks how many merge bases are available and where they are stored. To move private bases into the project, first inspect `update --portable --diff`.

### Review changes in CI

- `update --check` reports the number of components and registries compared. Its messages distinguish proposed changes, file conflicts and missing originals. Run `regpick <command> --help` for command-specific examples.
- Both [CI examples](https://github.com/akariworks-dev/regpick/tree/v0.36.0/examples/ci) run `doctor` and the update check. A current registry can still require local repairs. The new `summarizeProject(updateResult, doctorResult)` API exports a version 2 summary without source text, paths or package names.

### Upgrade from 0.35.0

- Keep `regpick.lock.json` in place. Pin the same Regpick version for developers and CI. An older CLI can suggest unnecessary updates for files first tracked with 0.36.0.
- Update the CI exporter, collector and workflow together. CLI JSON remains at schema version 1. `summarizeUpdate` still produces upstream-only version 1 summaries. The new example collector requires both checks.

[Tracking guide](https://regpick.vercel.app/preview/) · [Upgrade guide](https://regpick.vercel.app/changelog/) · [Compare with 0.35.0](https://github.com/akariworks-dev/regpick/compare/v0.35.0...v0.36.0)

## [0.35.0](https://github.com/akariworks-dev/regpick/compare/v0.34.0...v0.35.0) (2026-12-13)

Regpick can now track components installed by shadcn, preserve your edits during updates and check a proposed registry release across projects.

### Start tracking an existing component

- Use `track @acme/button --from <install-commit> --dry-run` to verify the original files against Git. Tracking saves the verified base and lock records while leaving project source files and packages alone.
- Reuse aliases and named registries from `components.json`. Check a local shadcn document with `validate <file.json> --format shadcn`. Installation stops if an item requires unsupported global CSS, theme, font or environment changes.

### Review updates with your team

- Share verified originals with `--portable` when you can commit their plain-text contents. Use `update --merge --diff` to inspect changes and `--expect-plan <id>` to reject a plan that has changed since review.
- Review an unpublished JSON artifact with `update --registry @acme --candidate ./release.json --merge --check --json`. Summarize updates with `regpick/review`. The optional TypeScript example checks proposed files in memory.
- Review suggestions for a narrow set of same-line JSX conflicts. Applying an update still requires resolving conflicts.

### Upgrade notes

- **Behavior change** — With the default policy, `add --yes` now stops before any conflicting writes. Review `add --diff` before using `--overwrite`. An explicit overwrite or skip policy still applies.
- Use Node.js 20.12 or newer. Check your installation with `npm ls regpick --depth=0` and confirm `npx regpick --version` prints `0.35.0`. Version 0.22.0 can write files even with preview flags.
- An empty update check reports `no_components`. It provides no coverage until you track or install a component.

[Track a shadcn component](https://regpick.vercel.app/preview/) · [Upgrade guide](https://regpick.vercel.app/changelog/) · [CI examples](https://github.com/akariworks-dev/regpick/tree/v0.35.0/examples/ci)

## [0.34.0](https://github.com/akariworks-dev/regpick/compare/v0.22.0...v0.34.0) (2026-12-12)

Regpick 0.34.0 brings the changes since 0.22.0 together in one release. You can now review file changes before installation, keep local edits during updates and check for updates in CI.

### Working with components

- Preview an install with `add --dry-run` and inspect upstream edits with `update --diff`. Select updates by component name, registry or exclusion.
- Save the original source with `--save-base` to opt into three-way merges with `update --merge`.
- Check installed files with `status`, diagnose project issues with `doctor` and preview deletions with `remove --dry-run`.
- Validate manifests with `validate` and use cached registries offline. Regpick rejects incomplete downloads and verifies files during recovery.

### Automation and the Node.js API

- Use `update --check --json` in CI. The package includes JSON schemas for command results, configuration and registries.
- Import `createRegpick` to plan installations and inspect projects from Node.js without writing files.

### Upgrading from 0.22.0

- Use Node.js 20.12 or newer. Check the installed version with `npm ls regpick --depth=0`. Version 0.22.0 can ignore preview flags and write files.
- Review scripts for unknown options and specify component names or `--all` for unattended selections.
- Commit local changes and run `npx regpick update --diff` with 0.34.0. The next successful lockfile write upgrades compatible v1 and v2 files to v3. It distinguishes components by registry and name. An update may record missing dependency information even if source files are unchanged.

[Getting started](https://regpick.vercel.app/getting-started/) · [Migration guide](https://regpick.vercel.app/changelog/#upgrading-from-0220) · [Road to 1.0](https://regpick.vercel.app/roadmap/)

## [0.22.0](https://github.com/akariworks-dev/regpick/compare/v0.21.0...v0.22.0) (2026-03-07)

### Features

* complete Sprint 1 – Types and Contracts ([5ec255e](https://github.com/akariworks-dev/regpick/commit/5ec255e64e8da794098411aa123a76088370c2be))
* **core:** finalize V6 architecture implementation and stabilize workflows ([ad69942](https://github.com/akariworks-dev/regpick/commit/ad69942912319ccf9ecd2d61349612dfe07d1521))
* **index:** export configuration model types for improved modularity ([cee1d4d](https://github.com/akariworks-dev/regpick/commit/cee1d4d3dd841d6a977c913b4a493e539e8bee29))
* **infra:** implement infrastructure adapters for registry, lockfile, and journal (Sprint 5) ([1deeaa8](https://github.com/akariworks-dev/regpick/commit/1deeaa8d26995a43868184764fad58732355760f))
* **recovery:** enhance recovery action handling and improve journal recovery process ([bc7bc2c](https://github.com/akariworks-dev/regpick/commit/bc7bc2c306a7786f206670d5fce468f817769a56))
* **workflow:** implement add/update workflows and integrate execution pipeline (Sprint 6) ([d7cfb45](https://github.com/akariworks-dev/regpick/commit/d7cfb45664328713525016e649049c99691ed19c))
* **workflow:** introduce update workflow and enhance CLI argument handling ([f9a86c1](https://github.com/akariworks-dev/regpick/commit/f9a86c185dd3e3542333eede8de05cb94dbc1f12))

### Bug Fixes

* **infra:** resolve compilation issues and finalize Effect-based container integration (Sprint 7) ([dfa088d](https://github.com/akariworks-dev/regpick/commit/dfa088ddeec4cd339c1834b8224af441ec98e467))

### Code Refactoring

* **core:** large-scale refactor of DI, workflows, SDK, and legacy cleanup ([1801e2c](https://github.com/akariworks-dev/regpick/commit/1801e2c7b856340b2adf546784acbbc81b86d98b))
* **core:** migrate domain models and implement VFS engine with recovery (Sprints 2–4) ([f1d3317](https://github.com/akariworks-dev/regpick/commit/f1d3317f420d99824599b419a0d2064794ab651d))
* **workflow:** extract add/update business logic into dedicated workflows (Sprint 6) ([f7c015b](https://github.com/akariworks-dev/regpick/commit/f7c015b90782c790ae0fb415193b14e74db4f4c7))

## [0.21.0](https://github.com/akariworks-dev/regpick/compare/v0.20.6...v0.21.0) (2026-03-05)

### Features

* migrate plugin system to Effect TS with Promise adapters ([1f798e0](https://github.com/akariworks-dev/regpick/commit/1f798e07afc1e08198d7ef7198ccab16eeb89471))

### Bug Fixes

* add log method to prompt and update related implementations for improved logging ([46fc424](https://github.com/akariworks-dev/regpick/commit/46fc42440bfda00553189e62576cf29665b3277d))
* add type property to plugins and update related schemas for pipeline integration ([999102a](https://github.com/akariworks-dev/regpick/commit/999102adf070ff18d0b39b64d8a4f73718942a00))
* enhance error handling and validation in registry and manifest processing ([1d33fdc](https://github.com/akariworks-dev/regpick/commit/1d33fdca31aeb968be5a6d5af305e1d94b4f65bb))
* improve error handling in normalizeManifestInline function for unsupported manifest structures ([196175e](https://github.com/akariworks-dev/regpick/commit/196175ec3f6c5470f92ca7edbc417be5e79cee7a))
* refactor add and update commands for improved lockfile handling and plugin integration ([f2cd71e](https://github.com/akariworks-dev/regpick/commit/f2cd71e45d6790d441e4364e95f7fda61dea15b4))
* refactor getPositionalArgs function for improved argument handling in query functions ([a470552](https://github.com/akariworks-dev/regpick/commit/a470552989e0a069ac031879d1bdbfcefd6a9934))
* simplify config access by removing optional chaining in various files ([e9d283e](https://github.com/akariworks-dev/regpick/commit/e9d283e2a73dbd132dadecdd21efa8bf4bb00e19))
* streamline type imports in types.ts for improved clarity and maintainability ([80ae6b9](https://github.com/akariworks-dev/regpick/commit/80ae6b996ff1def0ba3de912befb8858db1396ac))
* update FileSystemPort methods to support both string and Uint8Array types for file operations ([271dd3d](https://github.com/akariworks-dev/regpick/commit/271dd3d838ac794d77ee6c6154e6fbfd67daea86))
* update plugins handling in loadPlugins ([75714d8](https://github.com/akariworks-dev/regpick/commit/75714d8fde7045ae70f3eebc4ccbf8bcd99911c5))
* update types to use ResolvedRegpickConfig across multiple modules for consistency ([b290e7a](https://github.com/akariworks-dev/regpick/commit/b290e7aad5395228e584fc3a2eb7a0626725673e))

## [0.20.6](https://github.com/akariworks-dev/regpick/compare/v0.20.5...v0.20.6) (2026-03-05)

### Bug Fixes

* Supply complete defaults when a configuration section is omitted and report validation failures in referenced registry items. Packed components now carry their source directory ([c36e0f9](https://github.com/akariworks-dev/regpick/commit/c36e0f94396995b2b441090c382745402dfd4a2b)).

## [0.20.5](https://github.com/akariworks-dev/regpick/compare/v0.20.4...v0.20.5) (2026-03-05)

### Bug Fixes

* update resolveRegistryDependencies to handle cyclic dependencies and improve error reporting ([85eabc8](https://github.com/akariworks-dev/regpick/commit/85eabc8cbc99d3dfcfc15ab056272b6eae919845))

## [0.20.4](https://github.com/akariworks-dev/regpick/compare/v0.20.3...v0.20.4) (2026-03-05)

### Bug Fixes

* refactor error handling in various functions to use Effect.try for improved error management ([93bf1c3](https://github.com/akariworks-dev/regpick/commit/93bf1c39f9e0b2ace14ba801fcdf38dfed7800a7))

## [0.20.3](https://github.com/akariworks-dev/regpick/compare/v0.20.2...v0.20.3) (2026-03-05)

### Bug Fixes

* add discard option to concurrency settings in runPipeline and fix pipeline types ([24c5275](https://github.com/akariworks-dev/regpick/commit/24c5275fbd3d07c211d7f1e2652d3f7f26773d75))

## [0.20.2](https://github.com/akariworks-dev/regpick/compare/v0.20.1...v0.20.2) (2026-03-05)

### Bug Fixes

* update package.json to include types and exports for package.json ([9a2aee4](https://github.com/akariworks-dev/regpick/commit/9a2aee454055a266502d8e559afef09c12f35faf))

### Chores

* update dependencies to latest versions in package.json and package-lock.json ([f8f45fd](https://github.com/akariworks-dev/regpick/commit/f8f45fdd28bbc9dc23398f0adad64b79ca60f7cf))

## [0.20.1](https://github.com/akariworks-dev/regpick/compare/v0.20.0...v0.20.1) (2026-03-05)

### Chores

* remove @effect/schema dependency from package.json ([6b36af6](https://github.com/akariworks-dev/regpick/commit/6b36af63f1ff874f0c84bd059bd74f6812a4f89f))

### Code Refactoring

* segregate monolithic Runtime into granular Context Tags ([daf8ed0](https://github.com/akariworks-dev/regpick/commit/daf8ed06db0387601cfce9f2b01a7fd8fc332716))

## [0.20.0](https://github.com/akariworks-dev/regpick/compare/v0.19.1...v0.20.0) (2026-03-05)

### Features

* enhance error handling by introducing specific error types and updating related tests ([8c88f99](https://github.com/akariworks-dev/regpick/commit/8c88f99b4975a44588f62e828d0fc751225b9068))

## [0.19.1](https://github.com/akariworks-dev/regpick/compare/v0.19.0...v0.19.1) (2026-03-05)

### Bug Fixes

* invalid usage on process.cwd ([d2fc9a7](https://github.com/akariworks-dev/regpick/commit/d2fc9a71cd2db700186554e46afee41841bbdc41))

## [0.19.0](https://github.com/akariworks-dev/regpick/compare/v0.18.1...v0.19.0) (2026-03-05)

### Features

* drop v1 compatibility and enhance list command UI -m ([4aae582](https://github.com/akariworks-dev/regpick/commit/4aae582a236ffc6caccdd0a8f0c1b3c27da1e95e))

### Code Refactoring

* extract orchestrators for init, list, and pack commands to improve modularity ([7ff3f90](https://github.com/akariworks-dev/regpick/commit/7ff3f900c55f453106c4c22b9517d4ebcf918d99))
* reorganize update command logic and introduce update orchestrator ([633b1f9](https://github.com/akariworks-dev/regpick/commit/633b1f9574640668f0da41d517d1c924208d9024))
* simplify code by consolidating imports and streamlining function logic ([3ca3a2f](https://github.com/akariworks-dev/regpick/commit/3ca3a2fc6af11b9733b1f47ded13283bf31bac09))
* streamline test setup and improve code readability across multiple files ([4c5aeec](https://github.com/akariworks-dev/regpick/commit/4c5aeecacca57275d324eee32bf402b1056f97f9))

## [0.18.1](https://github.com/akariworks-dev/regpick/compare/v0.18.0...v0.18.1) (2026-03-04)

### Code Refactoring

* Separate interactive `add` prompts from the logic that chooses file writes based on existing targets and overwrite decisions ([f7916e2](https://github.com/akariworks-dev/regpick/commit/f7916e2a146cce5784266bcc4ea9896f33a92a66)).

## [0.18.0](https://github.com/akariworks-dev/regpick/compare/v0.17.0...v0.18.0) (2026-03-04)

### Features

* restructure project by moving config and lockfile handling to domain and core layers ([aa9205b](https://github.com/akariworks-dev/regpick/commit/aa9205be51053e9870fa28118edd4fc378458c22))

### Code Refactoring

* replace PipelineRenderer with runPipeline in add and update commands ([da282e5](https://github.com/akariworks-dev/regpick/commit/da282e5d26cba44ddcd2806bd8f39472eddb636c))
* streamline code by removing unnecessary line breaks and improving readability ([6cfabdb](https://github.com/akariworks-dev/regpick/commit/6cfabdb04d77a7a0304110e0f298994f8a5cc846))

## [0.17.0](https://github.com/akariworks-dev/regpick/compare/v0.16.8...v0.17.0) (2026-03-04)

### Features

* implement crash journal for partial failure recovery ([5a90fc3](https://github.com/akariworks-dev/regpick/commit/5a90fc3b28ee3e94e8fa7b6d0b08610effaff853))

## [0.16.8](https://github.com/akariworks-dev/regpick/compare/v0.16.7...v0.16.8) (2026-03-04)

### Code Refactoring

* **core:** reorder add plugin steps to prevent partial failures ([4d4c291](https://github.com/akariworks-dev/regpick/commit/4d4c2914782e38955d828ded6367da277fef0b26))

## [0.16.7](https://github.com/akariworks-dev/regpick/compare/v0.16.6...v0.16.7) (2026-03-04)

### Bug Fixes

* Track source and local file hashes separately to avoid repeated update prompts for unchanged components ([7b24ee8](https://github.com/akariworks-dev/regpick/commit/7b24ee8c2cf2bf6cde5a2c2a588e3acf5b88a6d0)).

## [0.16.6](https://github.com/akariworks-dev/regpick/compare/v0.16.5...v0.16.6) (2026-03-04)

### Bug Fixes

* Show the underlying cause of CLI failures, including stack traces and structured error details when available ([fb92044](https://github.com/akariworks-dev/regpick/commit/fb9204413acf8ebd5a433b222e5dd46857e613a4)).

The existing Git tag includes the hash change that first shipped on npm in 0.16.7. The npm package for 0.16.6 was built from `fb92044`.

## [0.16.5](https://github.com/akariworks-dev/regpick/compare/v0.16.4...v0.16.5) (2026-03-04)

### Code Refactoring

* command execution to use Effect for better error handling ([c8ebb5c](https://github.com/akariworks-dev/regpick/commit/c8ebb5c5bc46c2c3484b8828fca6f292547a45b2))
* migrate commands and tests to use Effect for improved error handling and async flow ([288ea8d](https://github.com/akariworks-dev/regpick/commit/288ea8dbfd258c07f55dfd6e676a37445e83bd0f))
* streamline registry loading and error handling using Effect ([aedf340](https://github.com/akariworks-dev/regpick/commit/aedf340e847d3da38d7e37430a45f812a736e58f))
* update error handling in add and update commands to use Effect for improved async flow ([49c5b0c](https://github.com/akariworks-dev/regpick/commit/49c5b0cd21a24682f5b594eb1bb9b9e89ae43e53))

## [0.16.4](https://github.com/akariworks-dev/regpick/compare/v0.16.3...v0.16.4) (2026-03-03)

### Code Refactoring

* migrate list and update commands to use Effect for better error handling and async flow ([b0fc259](https://github.com/akariworks-dev/regpick/commit/b0fc259ffe4a967c7a3e5b1ca34306f3441118f2))

## [0.16.3](https://github.com/akariworks-dev/regpick/compare/v0.16.2...v0.16.3) (2026-03-03)

### Code Refactoring

* migrate from Result type to Either in command functions ([b5dcb58](https://github.com/akariworks-dev/regpick/commit/b5dcb5893945dc322e6ef560c10758433db76377))
* migrate from valibot to effect for schema validation and error handling ([1138231](https://github.com/akariworks-dev/regpick/commit/11382314125d5a1ec386f067ab3f98aaa613ca28))
* replace Result type with Either in various modules ([1636562](https://github.com/akariworks-dev/regpick/commit/163656272a5810d85583e70d3621d62afed019a5))

## [0.16.2](https://github.com/akariworks-dev/regpick/compare/v0.16.1...v0.16.2) (2026-03-03)

### Performance Improvements

* implement KeyedMutex for concurrent and thread-safe VFS processing ([8c9053a](https://github.com/akariworks-dev/regpick/commit/8c9053a6f5994d76976a360e4f4305cada984c93))

## [0.16.1](https://github.com/akariworks-dev/regpick/compare/v0.16.0...v0.16.1) (2026-03-03)

### Code Refactoring

* enhance plugin retrieval logic to ensure proper object validation ([939f14d](https://github.com/akariworks-dev/regpick/commit/939f14d19bc74579deb30d728f287184ac4c5267))
* improve plugin handling and configuration validation across commands ([4aef175](https://github.com/akariworks-dev/regpick/commit/4aef175ba6f4fa4f2d4134841dbadda088484b47))
* replace legacy RegistryAdapter architecture with unified RegpickPlugin system ([2b89c5d](https://github.com/akariworks-dev/regpick/commit/2b89c5d994eb7caa7538f0f03d918fc871bb18a9))

## [0.16.0](https://github.com/akariworks-dev/regpick/compare/v0.15.0...v0.16.0) (2026-03-03)

### Features

* enhance flushToDisk method to handle directory creation and error reporting ([3849e65](https://github.com/akariworks-dev/regpick/commit/3849e658291032ecc35d4ed3e2e9d0c7203fb24a))

## [0.15.0](https://github.com/akariworks-dev/regpick/compare/v0.14.0...v0.15.0) (2026-03-03)

### Features

* update config file handling to support multiple formats and improve initialization logic ([0cd9bf9](https://github.com/akariworks-dev/regpick/commit/0cd9bf9e470797383d748a2bd3b7cd92ce6bec2b))

## [0.14.0](https://github.com/akariworks-dev/regpick/compare/v0.13.0...v0.14.0) (2026-03-03)

### Features

* refactor to Vite-like domain-driven architecture ([3cf5eb6](https://github.com/akariworks-dev/regpick/commit/3cf5eb60a5c7c7815a1887dc7865451010cc58cf))

## [0.13.0](https://github.com/akariworks-dev/regpick/compare/v0.12.0...v0.13.0) (2026-03-03)

### Features

* add registry adapter schema validation and improve adapter loading logic ([4993b4d](https://github.com/akariworks-dev/regpick/commit/4993b4d3f5bf7ec22c86083a18a0b9fcea672b61))

### Bug Fixes

* **vfs:** implement onError hooks, strict path normalizing, and support buffers ([7ff3f1f](https://github.com/akariworks-dev/regpick/commit/7ff3f1ff767151ff4a7c8d53ae05134901f57dd4))

### Code Refactoring

* format async function parameters and improve comments in VFS and PipelineRenderer ([89162e5](https://github.com/akariworks-dev/regpick/commit/89162e561f9e9f581a1091435379feba0cd368fb))
* remove saga steps and implementing direct file operations ([3cd863f](https://github.com/akariworks-dev/regpick/commit/3cd863fa9157b3a860cbcaa7d8efb4c27f7b6e54))

## [0.12.0](https://github.com/akariworks-dev/regpick/compare/v0.11.0...v0.12.0) (2026-03-02)

### Features

* introduce custom path resolver plugins ([5ac35bd](https://github.com/akariworks-dev/regpick/commit/5ac35bd2e4af54b994b576155f410ae2f3c65aa7))

## [0.11.0](https://github.com/akariworks-dev/regpick/compare/v0.10.1...v0.11.0) (2026-03-02)

### Features

* enhance registry adapter system with improved source tracking and state management ([07da138](https://github.com/akariworks-dev/regpick/commit/07da138d194a1bc32688cec29c2067334aea5792))
* implement extensible package manager plugin architecture ([2844630](https://github.com/akariworks-dev/regpick/commit/2844630d600e6b3a8e506ee60b987b379199ca06))
* implement extensible registry adapter system ([d27d331](https://github.com/akariworks-dev/regpick/commit/d27d331b0255e55a482967936dff96611f904a6d))

## [0.10.1](https://github.com/akariworks-dev/regpick/compare/v0.10.0...v0.10.1) (2026-03-01)

### Code Refactoring

* refactor command implementations to utilize a CQS pattern ([31ab07c](https://github.com/akariworks-dev/regpick/commit/31ab07cb91208673980d702f09b0ad5f6f286b88))
* streamline error handling in queryInstallPlanState function ([e0b2792](https://github.com/akariworks-dev/regpick/commit/e0b279242c806ea35e1c5312861d747e2da945c5))

## [0.10.0](https://github.com/akariworks-dev/regpick/compare/v0.9.4...v0.10.0) (2026-03-01)

### Features

* implement graceful rollbacks (SIGINT) and migrate update command to Saga ([ef7d3db](https://github.com/akariworks-dev/regpick/commit/ef7d3db159b515755b6abb9b77003421011f77fc))

## [0.9.4](https://github.com/akariworks-dev/regpick/compare/v0.9.3...v0.9.4) (2026-03-01)

### Code Refactoring

* add formatting step to pre-commit hook ([bb67973](https://github.com/akariworks-dev/regpick/commit/bb679734de36cf34cfdea2ca0a1ca7ff564e643c))

## [0.9.3](https://github.com/akariworks-dev/regpick/compare/v0.9.2...v0.9.3) (2026-03-01)

### Code Refactoring

* optimize file handling and error management in command execution ([e23b715](https://github.com/akariworks-dev/regpick/commit/e23b7156ad22afa0bfe6b4a6eae0cdd7e7d21a2e))

## [0.9.2](https://github.com/akariworks-dev/regpick/compare/v0.9.1...v0.9.2) (2026-03-01)

### Code Refactoring

* update import paths to use .js extensions and enhance type definitions ([9485387](https://github.com/akariworks-dev/regpick/commit/94853874fa5105a55dde0b28aedc58a6cb5ff52b))

## [0.9.1](https://github.com/akariworks-dev/regpick/compare/v0.9.0...v0.9.1) (2026-03-01)

### Code Refactoring

* enforce strict runtime type boundaries with valibot and format codebase ([1a20bd5](https://github.com/akariworks-dev/regpick/commit/1a20bd57d6e621455a37c0815536c6c2f7a498c6))

## [0.9.0](https://github.com/akariworks-dev/regpick/compare/v0.8.0...v0.9.0) (2026-03-01)

### Features

* add valibot for schema validation and enhance registry dependency resolution ([eba8c20](https://github.com/akariworks-dev/regpick/commit/eba8c2095019c437fef171eba42a161b3e74dd28))

### Styles

* format code for consistency and readability ([cdf79f7](https://github.com/akariworks-dev/regpick/commit/cdf79f70e5121287a69ede7dffca4c67f6aea579))

## [0.8.0](https://github.com/akariworks-dev/regpick/compare/v0.7.0...v0.8.0) (2026-03-01)

### Features

* use absolute paths with aliases and add e2e tests ([9b75766](https://github.com/akariworks-dev/regpick/commit/9b75766b2965b2d5f15704575b55025b6c0a021f))

## [0.7.0](https://github.com/akariworks-dev/regpick/compare/v0.6.8...v0.7.0) (2026-03-01)

### Features

* add Vercel Analytics integration and update Hero component version ([d199ab3](https://github.com/akariworks-dev/regpick/commit/d199ab3f4d59dd0efcb29891e64d4ce234fa08b4))

## [0.6.8](https://github.com/akariworks-dev/regpick/compare/v0.6.7...v0.6.8) (2026-03-01)

### Code Refactoring

* streamline prompt handling and improve code formatting in init and list commands ([1dd154b](https://github.com/akariworks-dev/regpick/commit/1dd154b51d7c890f627cd49787f5bf12e4b173d2))

## [0.6.7](https://github.com/akariworks-dev/regpick/compare/v0.6.6...v0.6.7) (2026-03-01)

### Code Refactoring

* improve user cancellation handling in prompt functions ([561b440](https://github.com/akariworks-dev/regpick/commit/561b440c73990daad0f34a24ae09495d92eae1fa))

## [0.6.6](https://github.com/akariworks-dev/regpick/compare/v0.6.5...v0.6.6) (2026-02-28)

### Code Refactoring

* improve code formatting and enhance GitHub URL handling in registry functions ([cfe4264](https://github.com/akariworks-dev/regpick/commit/cfe42641f73970eaf8f983b519f02fdb2259be9a))

## [0.6.5](https://github.com/akariworks-dev/regpick/compare/v0.6.4...v0.6.5) (2026-02-28)

### Code Refactoring

* enhance config reading logic and improve prompt interface with async imports ([bcee748](https://github.com/akariworks-dev/regpick/commit/bcee7481ce0d97e0c6cae3d27ffe1ecb816c0f58))

## [0.6.4](https://github.com/akariworks-dev/regpick/compare/v0.6.3...v0.6.4) (2026-02-28)

### Code Refactoring

* update diff implementation to use dynamic import and change TypeScript target to esnext ([ec3037c](https://github.com/akariworks-dev/regpick/commit/ec3037cc5c589c081ef29424a081099b3367fca1))

## [0.6.3](https://github.com/akariworks-dev/regpick/compare/v0.6.2...v0.6.3) (2026-02-28)

### Code Refactoring

* lazy load command modules and improve runtime initialization ([930d80b](https://github.com/akariworks-dev/regpick/commit/930d80b487dcbd8c1a73f37c84be9c9f089ab3ff))

## [0.6.2](https://github.com/akariworks-dev/regpick/compare/v0.6.1...v0.6.2) (2026-02-28)

### Code Refactoring

* clean up formatting and improve readability in pack.ts ([519401f](https://github.com/akariworks-dev/regpick/commit/519401faa28a3478ff47c92eee23b0eb32339118))

## [0.6.1](https://github.com/akariworks-dev/regpick/compare/v0.6.0...v0.6.1) (2026-02-28)

### Bug Fixes

* update Node.js engine requirement and remove unused dependencies ([b11a5f6](https://github.com/akariworks-dev/regpick/commit/b11a5f61fbbcae39cc9810fce4abf72c917fb930))

## [0.6.0](https://github.com/akariworks-dev/regpick/compare/v0.5.0...v0.6.0) (2026-02-28)

### Features

* update package dependencies, add unconfig, and implement readConfig tests ([aa74623](https://github.com/akariworks-dev/regpick/commit/aa74623c218c96be6f684527ecf19e62e78943f9))

## [0.5.0](https://github.com/akariworks-dev/regpick/compare/v0.4.0...v0.5.0) (2026-02-27)

### Features

* implement an animated 3D grid and particle background, replacing the previous orb animation ([9f2fac0](https://github.com/akariworks-dev/regpick/commit/9f2fac08f4e0fe06fb5e37098917ca087dc77067))

## [0.4.0](https://github.com/akariworks-dev/regpick/compare/v0.3.0...v0.4.0) (2026-02-27)

### Features

* redesign website hero section, update theme, enhance terminal UI ([5612898](https://github.com/akariworks-dev/regpick/commit/5612898386f23842eb3b73aab1306e3590701616))

## [0.3.0](https://github.com/akariworks-dev/regpick/compare/v0.2.12...v0.3.0) (2026-02-27)

### Features

* **website:** redesign landing page with Vite-inspired layout ([865cc48](https://github.com/akariworks-dev/regpick/commit/865cc48d48fdf50a3040486da6ab024492a68ced))

## [0.2.12](https://github.com/akariworks-dev/regpick/compare/v0.2.11...v0.2.12) (2026-02-27)

### Chores

* include config ([ff89151](https://github.com/akariworks-dev/regpick/commit/ff89151f932a544a0356082a77fc59887d91ffa3))
* test commit ([5e22ca5](https://github.com/akariworks-dev/regpick/commit/5e22ca56f9099ac9a1766542aa6c1b769e683207))
* test commit ([0d274e4](https://github.com/akariworks-dev/regpick/commit/0d274e473790dd36f0168ecf92c4cfc86d4416d6))

## [0.2.11](https://github.com/akariworks-dev/regpick/compare/v0.2.10...v0.2.11) (2026-02-27)

## [0.2.10](https://github.com/akariworks-dev/regpick/compare/v0.2.9...v0.2.10) (2026-02-27)

## [0.2.9](https://github.com/akariworks-dev/regpick/compare/v0.2.8...v0.2.9) (2026-02-27)

## [0.2.8](https://github.com/akariworks-dev/regpick/compare/v0.2.7...v0.2.8) (2026-02-27)

## [0.2.7](https://github.com/akariworks-dev/regpick/compare/v0.2.6...v0.2.7) (2026-02-27)

## [0.2.6](https://github.com/akariworks-dev/regpick/compare/v0.2.5...v0.2.6) (2026-02-27)

## [0.2.5](https://github.com/akariworks-dev/regpick/compare/v0.2.4...v0.2.5) (2026-02-27)

## [0.2.4](https://github.com/akariworks-dev/regpick/compare/v0.2.3...v0.2.4) (2026-02-27)

## [0.2.3](https://github.com/akariworks-dev/regpick/compare/v0.2.2...v0.2.3) (2026-02-27)

## [0.2.2](https://github.com/akariworks-dev/regpick/compare/v0.2.1...v0.2.2) (2026-02-26)


### Bug Fixes

* refine dry run condition in release workflow ([1973f02](https://github.com/akariworks-dev/regpick/commit/1973f022ea3912e6999fe763b8e0c116a4edc177))

## [0.2.1](https://github.com/akariworks-dev/regpick/compare/v0.2.0...v0.2.1) (2026-02-26)

## [0.2.0](https://github.com/akariworks-dev/regpick/releases/tag/v0.2.0) (2026-02-26)

### Features

* Add autocomplete to the component picker ([813d82a](https://github.com/akariworks-dev/regpick/commit/813d82a371e7628be2f211f99af194738c2ee6aa)).
