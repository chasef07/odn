# Changelog

## [7.7.0](https://github.com/chasef07/odn/compare/v7.6.0...v7.7.0) (2026-12-27)


### Features

* **admin:** add a Calls tab with voice agent transcripts ([#176](https://github.com/chasef07/odn/issues/176)) ([52ea21e](https://github.com/chasef07/odn/commit/52ea21e6d9cc5c989206bb582634d61fd6f410a4))
* **admin:** ask for the refund reason, message with an approval, and show email history ([#181](https://github.com/chasef07/odn/issues/181)) ([75d11ca](https://github.com/chasef07/odn/commit/75d11ca35a22bdb3ee13b2f12c4134a182ebf9db))
* **admin:** decide a whole support case on one screen ([#180](https://github.com/chasef07/odn/issues/180)) ([8b11494](https://github.com/chasef07/odn/commit/8b1149484442c6d136e52f64984a87ee886f443b))
* **admin:** let Jason and Ava flag what the agent got wrong ([#187](https://github.com/chasef07/odn/issues/187)) ([25ec35b](https://github.com/chasef07/odn/commit/25ec35be39cdfa22531696974200ebbd6433bade))
* **admin:** make the case screen simpler to act on ([#198](https://github.com/chasef07/odn/issues/198)) ([f30ab74](https://github.com/chasef07/odn/commit/f30ab74eb8061adb0ecdfd548d489208e0893d93))
* **admin:** reply to the patient and mark any case as handled ([#202](https://github.com/chasef07/odn/issues/202)) ([b46782d](https://github.com/chasef07/odn/commit/b46782dc71ace5d982f11aa69bc044f781cd99bb))
* **email-agent:** act on what patients say, never drop a refund, and read spam ([#196](https://github.com/chasef07/odn/issues/196)) ([01c443e](https://github.com/chasef07/odn/commit/01c443e2eadba90678d3729d74a7123e68f63b03))
* **intake:** give every symptom its own checkbox ([#175](https://github.com/chasef07/odn/issues/175)) ([5d8ace1](https://github.com/chasef07/odn/commit/5d8ace1975b9324d7a6c278dfcba6c7ffeb44760))


### Bug Fixes

* **admin:** confirm a sent note, close handled cases and line up the denial reason menu ([#200](https://github.com/chasef07/odn/issues/200)) ([2456ac4](https://github.com/chasef07/odn/commit/2456ac4315db32adc2eddf6fee5720ac164409c4))
* **admin:** name the open refund at Approve and let a stuck refund be finished ([#186](https://github.com/chasef07/odn/issues/186)) ([1f72289](https://github.com/chasef07/odn/commit/1f72289c8ba12987c550c219584ad5937495bc4f))
* **email-agent:** catch emergencies the yes/no safety question misses ([#188](https://github.com/chasef07/odn/issues/188)) ([9e8b986](https://github.com/chasef07/odn/commit/9e8b986df8445134ff5001e3489676b857e7e6c8))
* **email-agent:** never lose a patient request or hide it from Jason ([#179](https://github.com/chasef07/odn/issues/179)) ([848cbda](https://github.com/chasef07/odn/commit/848cbdae5e7b0e3d26c150518c6f38b607c82889))
* **email-agent:** send Ava's three refund replies in the right situations ([#201](https://github.com/chasef07/odn/issues/201)) ([31fac83](https://github.com/chasef07/odn/commit/31fac83bd6b6865e6c112d61060807779e6ddbe4))
* **email-agent:** stop AI calls that think until they run out and answer nothing ([#182](https://github.com/chasef07/odn/issues/182)) ([6d498c5](https://github.com/chasef07/odn/commit/6d498c5ef58e42e8b68b4289d5497bdd578616b4))
* **email-agent:** tell the patient when their email goes to Jason ([#184](https://github.com/chasef07/odn/issues/184)) ([31154f9](https://github.com/chasef07/odn/commit/31154f9f40890a5ace3f4eb17c99522ffef5b8ff))

## [7.6.0](https://github.com/chasef07/odn/compare/v7.5.0...v7.6.0) (2026-12-22)


### Features

* **admin:** always offer a refund on issues whose order is Maybe ([#173](https://github.com/chasef07/odn/issues/173)) ([f7936a4](https://github.com/chasef07/odn/commit/f7936a4e38d5d469a41ac2499e199f13a398a4ef))
* **admin:** show why an order was marked Maybe when it is re-reviewed ([#171](https://github.com/chasef07/odn/issues/171)) ([f92a46e](https://github.com/chasef07/odn/commit/f92a46e9e840d3854e86cb2b2a1aeace3433b0bc))


### Bug Fixes

* await the purchase confirmation SMS in the Stripe webhook ([#165](https://github.com/chasef07/odn/issues/165)) ([c7ddfd1](https://github.com/chasef07/odn/commit/c7ddfd1710db66ad9257de141ad71c9654710b33))
* raise Telnyx send timeout to 10s and log send duration ([#164](https://github.com/chasef07/odn/issues/164)) ([23d749e](https://github.com/chasef07/odn/commit/23d749ebf550bea800cd79fdbd3941cd78001bf3))

## [7.5.0](https://github.com/chasef07/odn/compare/v7.4.0...v7.5.0) (2026-12-21)


### Features

* add Cloud Monitoring alert policies for webhooks, Cloud SQL and schedulers ([#160](https://github.com/chasef07/odn/issues/160)) ([343de4b](https://github.com/chasef07/odn/commit/343de4b535be36ef583c3f8445df7c1471450cf0))
* **email-agent:** work out the order, attach it to hand-offs, close thank-yous quietly, never repeat ([#162](https://github.com/chasef07/odn/issues/162)) ([16cdaf0](https://github.com/chasef07/odn/commit/16cdaf035861551474797d97649417b38982c643))
* **support:** close the matching SMS ticket or email case, plus Jason's email agent feedback ([#166](https://github.com/chasef07/odn/issues/166)) ([86ec6a1](https://github.com/chasef07/odn/commit/86ec6a1b6dc23768368226d4bc683bd8495c4dc7))


### Bug Fixes

* **email-agent:** one send gate per case, so the agent stops looping on chasers and thank-yous ([#167](https://github.com/chasef07/odn/issues/167)) ([d5b81f2](https://github.com/chasef07/odn/commit/d5b81f2ebdea9993d4f3e0e345ead4b87d20d7a1))
* serve apple-touch-icon requests from the existing app icon ([#157](https://github.com/chasef07/odn/issues/157)) ([b92f554](https://github.com/chasef07/odn/commit/b92f55438220ff8f1d50124a98badbec7d0f8f4d))

## [7.4.0](https://github.com/chasef07/odn/compare/v7.3.0...v7.4.0) (2026-12-20)


### Features

* **email-agent:** customer-service wording, Tahoma HTML replies, after-hours notice ([#155](https://github.com/chasef07/odn/issues/155)) ([0c4e5b1](https://github.com/chasef07/odn/commit/0c4e5b108daa563948887f3358923211da5035ad))

## [7.3.0](https://github.com/chasef07/odn/compare/v7.2.0...v7.3.0) (2026-12-20)


### Features

* **email-agent:** get Flagged cases to Jason and close cases he answers ([#152](https://github.com/chasef07/odn/issues/152)) ([b0b01e0](https://github.com/chasef07/odn/commit/b0b01e0ee13ce8d39506b6861068f64e3af88cd1))

## [7.2.0](https://github.com/chasef07/odn/compare/v7.1.0...v7.2.0) (2026-12-20)


### Features

* **admin:** inline note actions, unified Approve/Deny/Maybe, and auto-close cases ([#149](https://github.com/chasef07/odn/issues/149)) ([46001c1](https://github.com/chasef07/odn/commit/46001c113a585346395634bc0b26253184e7b800))

## [7.1.0](https://github.com/chasef07/odn/compare/v7.0.0...v7.1.0) (2026-12-20)


### Features

* **email-agent:** mark Gmail thread read after agent replies ([#147](https://github.com/chasef07/odn/issues/147)) ([d4547a1](https://github.com/chasef07/odn/commit/d4547a1202c92eb725639afede2c006409e56c95))

## [7.0.0](https://github.com/chasef07/odn/compare/v6.10.0...v7.0.0) (2026-12-20)


### Features

* **email-agent:** chat playground, recorded patient mail, seeded test patients and per-tag scenarios ([#134](https://github.com/chasef07/odn/issues/134)) ([abcfaac](https://github.com/chasef07/odn/commit/abcfaac768ce4bfccc6119f3fab2b1ed2316d1d9))
* **email-agent:** classify emails with Telnyx decision models ([#115](https://github.com/chasef07/odn/issues/115)) ([1ee40ab](https://github.com/chasef07/odn/commit/1ee40ab2272994724b1c75d7f903a3e9ceb07dd0))
* **email-agent:** collect-then-queue workflows for requests only Jason decides ([#133](https://github.com/chasef07/odn/issues/133)) ([4cff12e](https://github.com/chasef07/odn/commit/4cff12e663e3db728887de7acb1ee23126817f2f))
* **email-agent:** note_status workflow end to end, dry-run by default ([#121](https://github.com/chasef07/odn/issues/121)) ([3606854](https://github.com/chasef07/odn/commit/3606854e6f77950898cdbb969604266857c9ed0a))
* **email-agent:** route from case state, one date family, GLM knowledge-base answers, gaps and clarifying questions ([#137](https://github.com/chasef07/odn/issues/137)) ([0a33620](https://github.com/chasef07/odn/commit/0a3362046e2c1357194292da6658f2fbef9d4ac0))
* **email-agent:** staging playground to try an email and see the agent's actions and reply ([#124](https://github.com/chasef07/odn/issues/124)) ([fce1e74](https://github.com/chasef07/odn/commit/fce1e746c5761d20098bc591bd74193781093692))
* **email-agent:** support cases, history and the Changes for Review queue ([#131](https://github.com/chasef07/odn/issues/131)) ([2cdd9a3](https://github.com/chasef07/odn/commit/2cdd9a3be9d9186adce657b1ed5bd24e6cb9ca4a))
* **email-agent:** template and FAQ intents ([#130](https://github.com/chasef07/odn/issues/130)) ([aa87e4a](https://github.com/chasef07/odn/commit/aa87e4acdd011df1686a6c9165686e1c8933f613))
* **email-eval:** synthetic patient emails and a classifier eval runner ([#117](https://github.com/chasef07/odn/issues/117)) ([e0cb511](https://github.com/chasef07/odn/commit/e0cb511768a1b55718bc58339c2ce7e87a03bd26))
* **email-eval:** workflow evals for whole note_status conversations ([#120](https://github.com/chasef07/odn/issues/120)) ([a697409](https://github.com/chasef07/odn/commit/a69740927eed43d0ccb6501e58567dcbd4c942e4))
* **email:** poll the support Gmail inbox and store customer emails ([#116](https://github.com/chasef07/odn/issues/116)) ([74b2c2f](https://github.com/chasef07/odn/commit/74b2c2ff1e11a80dcbfab1756ce32536676ec6b1))
* **verify:** add bearer-protected note verification endpoint for the voice agent ([#136](https://github.com/chasef07/odn/issues/136)) ([22d9f24](https://github.com/chasef07/odn/commit/22d9f24728d694c31135507a6a55b03fa90cb8cc))


### Bug Fixes

* **deploy:** pass VOICE_AGENT_SECRET to Cloud Run ([#138](https://github.com/chasef07/odn/issues/138)) ([f0c02d8](https://github.com/chasef07/odn/commit/f0c02d80025d33a5ad6207fbecebda49dfc4b60c))


### Performance Improvements

* **db:** index submission lookups by email, patient identity, review time and phone ([#139](https://github.com/chasef07/odn/issues/139)) ([52ab91a](https://github.com/chasef07/odn/commit/52ab91af8634eb3badb69b1ef909110383b66048))


### Miscellaneous Chores

* prepare major release 7.0.0 ([705538c](https://github.com/chasef07/odn/commit/705538cc57407cb6bb8b3805c2b72c93a2c6c43c))

## [6.10.0](https://github.com/chasef07/odn/compare/v6.9.1...v6.10.0) (2026-12-01)


### Features

* **intake:** ask a caregiver's medical issue and refuse travel notes for insurance claims ([#110](https://github.com/chasef07/odn/issues/110)) ([ed68b02](https://github.com/chasef07/odn/commit/ed68b02c6d754e68b9645396915f77713623f6f3))


### Bug Fixes

* **blog:** server-render each post at /blog/[slug] so Google can index it ([#108](https://github.com/chasef07/odn/issues/108)) ([957a87b](https://github.com/chasef07/odn/commit/957a87b1dcfb4326a443abd4a981148e50f3f958))

## [6.9.1](https://github.com/chasef07/odn/compare/v6.9.0...v6.9.1) (2026-11-29)


### Bug Fixes

* **email:** match the team inbox in display-name bounce recipients ([#106](https://github.com/chasef07/odn/issues/106)) ([d20159c](https://github.com/chasef07/odn/commit/d20159cb1eda39017440c51dd78b8f773aeedfd9))

## [6.9.0](https://github.com/chasef07/odn/compare/v6.8.1...v6.9.0) (2026-11-27)


### Features

* **admin:** ask minors for guardian consent by SMS and let admins add a guardian ([#104](https://github.com/chasef07/odn/issues/104)) ([f12b407](https://github.com/chasef07/odn/commit/f12b4073512c8734bdce9705bc423a297bdbc70f))

## [6.8.1](https://github.com/chasef07/odn/compare/v6.8.0...v6.8.1) (2026-11-24)


### Bug Fixes

* **email:** stop bounce alerts from alerting about themselves ([#102](https://github.com/chasef07/odn/issues/102)) ([3fa3e81](https://github.com/chasef07/odn/commit/3fa3e815614237b875494948eb0222e0dce4e6d0))

## [6.8.0](https://github.com/chasef07/odn/compare/v6.7.1...v6.8.0) (2026-11-20)


### Features

* **sms-support:** use the clinic's wording for found-note, overnight and note-update texts ([#100](https://github.com/chasef07/odn/issues/100)) ([c561421](https://github.com/chasef07/odn/commit/c56142150e99c45f5787217b88e62f2176e964af))

## [6.7.1](https://github.com/chasef07/odn/compare/v6.7.0...v6.7.1) (2026-11-19)


### Bug Fixes

* **db:** renumber the injury body-part migration to 0019 ([#98](https://github.com/chasef07/odn/issues/98)) ([b1a1646](https://github.com/chasef07/odn/commit/b1a1646bcf5c139fc13eadcdcfb259463075d49d))

## [6.7.0](https://github.com/chasef07/odn/compare/v6.6.0...v6.7.0) (2026-11-19)


### Features

* **admin:** group SMS support queue by phone and show a number's other conversations ([#94](https://github.com/chasef07/odn/issues/94)) ([b90bb61](https://github.com/chasef07/odn/commit/b90bb61360dbbefed4a26e102d9201efb1244d2d))
* **intake:** ask which body part is affected for an accident or injury ([#96](https://github.com/chasef07/odn/issues/96)) ([f5075ee](https://github.com/chasef07/odn/commit/f5075ee935749056cbe3b9c1bc6f200ac13c1541))
* **sms-support:** send an overnight offline notice with an admin toggle ([#95](https://github.com/chasef07/odn/issues/95)) ([8b36fba](https://github.com/chasef07/odn/commit/8b36fbac40820b37ddfdd69abad4354ffdc6f858))

## [6.6.0](https://github.com/chasef07/odn/compare/v6.5.1...v6.6.0) (2026-11-16)


### Features

* **agent:** let the data agent query Google Ads ([#73](https://github.com/chasef07/odn/issues/73)) ([ca2f9d9](https://github.com/chasef07/odn/commit/ca2f9d90f18a997339f3b45d38ff3c4d890cfb50))

## [6.5.1](https://github.com/chasef07/odn/compare/v6.5.0...v6.5.1) (2026-11-15)


### Bug Fixes

* **admin:** show the patient's Other text for symptoms, purpose and reason on every admin view ([#90](https://github.com/chasef07/odn/issues/90)) ([208aae8](https://github.com/chasef07/odn/commit/208aae8b06879acf1145b6c8102cb36a56179b31))

## [6.5.0](https://github.com/chasef07/odn/compare/v6.4.0...v6.5.0) (2026-11-15)


### Features

* **admin:** flag a patient from review and show FLAGGED on their later charts ([#84](https://github.com/chasef07/odn/issues/84)) ([5252902](https://github.com/chasef07/odn/commit/5252902401aeb3754313fa590943be14479437f6))
* **admin:** list pending reviews from the dashboard and open any one in the review view ([#83](https://github.com/chasef07/odn/issues/83)) ([1a86e1c](https://github.com/chasef07/odn/commit/1a86e1ceb10e05b2b6a0799d0b1a593c29531cda))
* **intake:** ask what kind of doctor's appointment the patient had ([#85](https://github.com/chasef07/odn/issues/85)) ([d518dbc](https://github.com/chasef07/odn/commit/d518dbce03c450c60f33b12386bc4475e090dca7))


### Bug Fixes

* **admin:** keep admins signed in and sign in with a Google popup ([#89](https://github.com/chasef07/odn/issues/89)) ([f5559e8](https://github.com/chasef07/odn/commit/f5559e83d3090d91187fdf3de26bd25dcf0cef6b))
* **db:** renumber the appointment-type migration and fill the pending fixture ([#88](https://github.com/chasef07/odn/issues/88)) ([d0b6cb6](https://github.com/chasef07/odn/commit/d0b6cb6366e62203c43a8aceabf3ecc688cf8cba))
* **intake:** limit absence start to 7 New York days back ([#82](https://github.com/chasef07/odn/issues/82)) ([e5c0794](https://github.com/chasef07/odn/commit/e5c0794f20de326845f384fc20938a13896b0ea5))
* **sms:** send the ticket reply once, answer thank-yous, and name patients by phone ([#87](https://github.com/chasef07/odn/issues/87)) ([1b16a98](https://github.com/chasef07/odn/commit/1b16a98abea184a504637e615d0c83ff10aaf453))

## [6.4.0](https://github.com/chasef07/odn/compare/v6.3.0...v6.4.0) (2026-11-09)


### Features

* **admin:** leave "with no restrictions" off the doctor note unless an admin turns it on ([#80](https://github.com/chasef07/odn/issues/80)) ([cc75e55](https://github.com/chasef07/odn/commit/cc75e559985fa02fbce1198d28ce4d14adff72ec))

## [6.3.0](https://github.com/chasef07/odn/compare/v6.2.1...v6.3.0) (2026-11-09)


### Features

* **admin:** email an after-visit summary PDF from approved and denied charts ([#74](https://github.com/chasef07/odn/issues/74)) ([e9cbc61](https://github.com/chasef07/odn/commit/e9cbc61fb07851333bb0cbc5e741d2049347518f))
* **admin:** one-page after-visit summary with switchable, editable free-text answers and reworded consent ([#76](https://github.com/chasef07/odn/issues/76)) ([de3427f](https://github.com/chasef07/odn/commit/de3427f5c1a914b4184fd0178a929bf4580a0bb1))
* **intake:** let phones autofill name, email, phone and state ([#67](https://github.com/chasef07/odn/issues/67)) ([8147c6c](https://github.com/chasef07/odn/commit/8147c6cb9747ac3fc0d6b647233307d5445e5246))
* **intake:** mobile polish for the intake form and a site-wide flag language menu ([#75](https://github.com/chasef07/odn/issues/75)) ([afb353d](https://github.com/chasef07/odn/commit/afb353db9a53476a728e6d8859d9cac27f070074))
* **intake:** preselect the patient's state from their location ([#68](https://github.com/chasef07/odn/issues/68)) ([179301a](https://github.com/chasef07/odn/commit/179301a6df81a31a1df2f51351c72dd43b2f7778))


### Reverts

* **intake:** take the mobile polish ([#75](https://github.com/chasef07/odn/issues/75)) and state preselect ([#68](https://github.com/chasef07/odn/issues/68)) off staging ([#77](https://github.com/chasef07/odn/issues/77)) ([0126373](https://github.com/chasef07/odn/commit/0126373d7bed85a390f31cab733f94619c69a7c8))

## [6.2.1](https://github.com/chasef07/odn/compare/v6.2.0...v6.2.1) (2026-10-30)


### Bug Fixes

* **mobile:** show the full review card on phones and polish mobile layout ([#65](https://github.com/chasef07/odn/issues/65)) ([ceba8cc](https://github.com/chasef07/odn/commit/ceba8cc6e6ae36e932158959e7cd7e74f9009203))

## [6.2.0](https://github.com/chasef07/odn/compare/v6.1.0...v6.2.0) (2026-10-29)


### Features

* **admin:** save data agent threads and reopen them from a sidebar ([#60](https://github.com/chasef07/odn/issues/60)) ([2cf80a6](https://github.com/chasef07/odn/commit/2cf80a6e73bda7f8e7cc31f28547d96e913523e9))


### Performance Improvements

* **admin:** keep the agent panel and sidebar in a layout so threads open fast ([#64](https://github.com/chasef07/odn/issues/64)) ([d57de94](https://github.com/chasef07/odn/commit/d57de94fc0cf34f814530e0e1a95106d89cbb12c))

## [6.1.0](https://github.com/chasef07/odn/compare/v6.0.0...v6.1.0) (2026-10-26)


### Features

* add Accommodations admin denial reason ([#163](https://github.com/chasef07/odn/issues/163)) ([1cd8039](https://github.com/chasef07/odn/commit/1cd8039587e3c84e9782b904a64decb3f162e00c))
* add npm run check, an enforced AGENTS.md and a doc-reference check ([9f90557](https://github.com/chasef07/odn/commit/9f90557569cf504c8a13f885a9b20b006324ace4))
* add Spanish site experience ([59e8910](https://github.com/chasef07/odn/commit/59e8910f106bcd43ad66c30213dfab602262a2c7))
* add Spanish site experience ([de2029c](https://github.com/chasef07/odn/commit/de2029c0d780ab166e16a3cb8e3f157be44e75d7))
* add Under 18 maybe reason with guardian authorization email ([#164](https://github.com/chasef07/odn/issues/164)) ([57de659](https://github.com/chasef07/odn/commit/57de6590cca53477d54346a22d61c18541fd07d8))
* **admin:** add a read-only data agent at /admin/agent ([4dfec42](https://github.com/chasef07/odn/commit/4dfec427b1548ed3b213390048c7c86a2b435109))
* **admin:** add more info needed email option ([5712a3c](https://github.com/chasef07/odn/commit/5712a3ce853670f4af20366e7f340add999e1d1d))
* **admin:** add more info needed email option ([5bbeed8](https://github.com/chasef07/odn/commit/5bbeed8c70ca1d61ba0b588a0c24de184bc2def0))
* **admin:** check the admin session inside every admin server action ([288b887](https://github.com/chasef07/odn/commit/288b88759b90e00e2447f07507da711c0e4d289c))
* **admin:** show only the data agent's answer and charts ([781db22](https://github.com/chasef07/odn/commit/781db229674631fd5a12322210ba4f66d2e0cc42))
* **admin:** show only the data agent's answer and charts ([515dde8](https://github.com/chasef07/odn/commit/515dde8cbda0739909d3bb4d7e3af1245ca158a3))
* **admin:** show repeat customer totals and new vs returning notes above the chat ([d4ea78e](https://github.com/chasef07/odn/commit/d4ea78e943c80ea2d88248b8236a663a6bfef954))
* **admin:** sign doctors in with Google, limited to ADMIN_EMAILS ([11bd9bc](https://github.com/chasef07/odn/commit/11bd9bcc9e212ec224d26e6d3bda8613cf3a96cb))
* **admin:** sign doctors in with Google, limited to ADMIN_EMAILS ([34c93e4](https://github.com/chasef07/odn/commit/34c93e48359aa3e8923a1c3787de14292aded10d))
* **auth:** run better-auth on the pg pool ([cf7804c](https://github.com/chasef07/odn/commit/cf7804c120b4c9e059d7d184f32d6ca5d685b308))
* **check:** add a SQL mutation check for db-tested modules ([b6a9c33](https://github.com/chasef07/odn/commit/b6a9c33bd10a535d039c61bb62af9f8b06de3d3a))
* **check:** fail on an inline eslint-disable that names a local/ rule ([f2bb9b4](https://github.com/chasef07/odn/commit/f2bb9b48a9df7706cbad681fd10642a13730d933))
* **check:** fail when eslint-suppressions.json grows against the PR base ([7ea6f1c](https://github.com/chasef07/odn/commit/7ea6f1c52f02ef731b148e925585bbcc23f09111))
* **check:** mutate IS DISTINCT FROM and IS NOT DISTINCT FROM ([fdea8bd](https://github.com/chasef07/odn/commit/fdea8bd1324bf1ae70649744ad233a43ddf135ec))
* **check:** mutate SET values, comparisons, status lists, transactions and RETURNING ([f9ae8b1](https://github.com/chasef07/odn/commit/f9ae8b1c633bd3e3fe8fbac4a3f407fe57101548))
* complete Spanish site localization ([d5bfd14](https://github.com/chasef07/odn/commit/d5bfd14cb2e613bd689998ef26e1c987951b3a37))
* dashboard analytics updates for F&F and business analytics ([48a40b8](https://github.com/chasef07/odn/commit/48a40b89cf21d8e38da6782334c21500a7a5e0ea))
* **dates:** add DateOnly and Instant in one date module ([7e1a328](https://github.com/chasef07/odn/commit/7e1a32879edd376139fb9ce97802f9406ddf6bbc))
* **db:** add submissionDetails table without the lifecycle columns ([62e940d](https://github.com/chasef07/odn/commit/62e940dd427bf7c2fcab5d3de77907a33b5d34ca))
* **db:** add the db executor and transactions on the pool ([1cd9055](https://github.com/chasef07/odn/commit/1cd9055d5479166eb57f3178fa92b12920425de9))
* **db:** add the SMS support lifecycle table ([5d520e8](https://github.com/chasef07/odn/commit/5d520e819665da175ff8e66363fb9fded4ac9f6f))
* **db:** add the SQL migration runner, the adopt step and a PGlite test database ([c41236f](https://github.com/chasef07/odn/commit/c41236fc26d606bc6d2def6edab7c0ba52e8fc08))
* **db:** add the sql tag with typed selections ([a1a8519](https://github.com/chasef07/odn/commit/a1a85191d1dcca512aeca8f5cc10577bc36a2689))
* **db:** add the submission lifecycle table with one guarded UPDATE ... RETURNING ([ae44c0c](https://github.com/chasef07/odn/commit/ae44c0c97cae79044726b0cfcfaad67213049979))
* **db:** copy the seven Prisma migrations as numbered SQL files ([3366942](https://github.com/chasef07/odn/commit/3366942cf074f994c0f35d46d1a8f108c08808af))
* **db:** direction() builds an ORDER BY direction without raw() ([6e312ba](https://github.com/chasef07/odn/commit/6e312ba2db22eb544b5888fc3f27ea23c5533e8a))
* **db:** give every column descriptor a scalar kind tied to its domain type ([7fdcaca](https://github.com/chasef07/odn/commit/7fdcaca8a851e9266b069fc1496e6f866fd817c9))
* **db:** refuse transaction control, lock with a timeout, and detect Prisma drift ([765e512](https://github.com/chasef07/odn/commit/765e512f8d348a7480fce71578f824b1ca6a7264))
* **db:** resolve db.* and nested db.transaction to the held transaction client, and close the tx handle on finish ([7d77d9e](https://github.com/chasef07/odn/commit/7d77d9e425db10666b13a839ee11ae00c549e41f))
* **db:** SQL migration runner, Prisma history adopt step and PGlite test database ([9eccc11](https://github.com/chasef07/odn/commit/9eccc115e98b65011ddce361732fa9b356cce7f0))
* **db:** sql tag, table descriptors and db executor for the pg rewrite ([21ae139](https://github.com/chasef07/odn/commit/21ae13980b757db6982715e5e624abbaa0f8d50e))
* deploy staging to Cloud Run with Cloud SQL over the unix socket ([ace1d60](https://github.com/chasef07/odn/commit/ace1d6090c3a17323ce950627cd18760f475ecb4))
* deploy staging to Cloud Run with Cloud SQL over the unix socket ([2d4610c](https://github.com/chasef07/odn/commit/2d4610c66a1eb77224c56d987b2f7dae5be5828c))
* **deploy:** run the migration runner in Cloud Build and the production workflow ([b110a9b](https://github.com/chasef07/odn/commit/b110a9bcca315f907828dfb5eff7b4249c268f73))
* fire purchase conversion only after Stripe confirms payment ([#167](https://github.com/chasef07/odn/issues/167)) ([075745f](https://github.com/chasef07/odn/commit/075745f1a7adf6232db5cdbd512bc4de0c90aa91))
* **intake:** drive steps, progress, back links, and robots from INTAKE_STEPS ([04f48af](https://github.com/chasef07/odn/commit/04f48af1aadb67ff16f1470867b7a2b5aa7aa474))
* **intake:** one zod schema set for the forms and the server boundary ([b9a8705](https://github.com/chasef07/odn/commit/b9a8705c33486afa1debff58d2bac96c0ebb72b7))
* **intake:** one zod schema set, INTAKE_STEPS table and shadow-mode server parse ([5e7457e](https://github.com/chasef07/odn/commit/5e7457e7fc0c6340fa3794f5939aa399d60e8a53))
* **lint:** add local/lifecycle-owner so only the lifecycle writes status and refunds ([54f1cf9](https://github.com/chasef07/odn/commit/54f1cf97486e5b8377dd6aea6588a7f1c2021814))
* **lint:** add local/sms-lifecycle-owner ([99c0779](https://github.com/chasef07/odn/commit/99c07798515c629dac785da5555047c52a1832ec))
* **lint:** ban database access outside src/db ([bc77e79](https://github.com/chasef07/odn/commit/bc77e793340e3c7e2f3f2f98de16d5200d5a9f21))
* **lint:** ban hand-built date parsing outside src/lib/dates.ts ([7a5e567](https://github.com/chasef07/odn/commit/7a5e56700e954e194b89e13c10755588fc9c0643))
* **lint:** enforce the env and SDK boundaries with local rules ([c25711e](https://github.com/chasef07/odn/commit/c25711e94330b941046abeba51d47b54e36ef524))
* **lint:** flag Date.UTC, Date.parse, part-built Dates and local getters ([6a7c0e8](https://github.com/chasef07/odn/commit/6a7c0e809f7755689e91688ba60d51bd7dff1ef2))
* **lint:** make lifecycle-owner enforce what its AGENTS.md row says ([9a94d76](https://github.com/chasef07/odn/commit/9a94d76db4ba7a53e4bf7446b09f039b8685e3c2))
* **lint:** require adminAction for every admin server action ([2fabf2b](https://github.com/chasef07/odn/commit/2fabf2b420476d0cf2ef1dd38f247ccb3dc80e6d))
* **lint:** widen local/no-adhoc-dates to Intl formatters, parse chains and import() ([b12100c](https://github.com/chasef07/odn/commit/b12100cd5a273780379cfbf2a2580153b10f2390))
* move note verification to P Health Clinic ([9376fef](https://github.com/chasef07/odn/commit/9376fefccdef4e258276a667b875f194b5b96d89))
* record traffic source on every paid order ([#168](https://github.com/chasef07/odn/issues/168)) ([5b4c1fd](https://github.com/chasef07/odn/commit/5b4c1fdb80520bce213eaeb1ec69e55f440fea76))
* **scripts:** settle a stranded refund reservation from Stripe's refund list ([d93381d](https://github.com/chasef07/odn/commit/d93381dc93441fd5112b9904072dda7869a399e3))
* **sms:** make outbound SMS an explicit TELNYX_SMS_ENABLED switch ([b3d12d2](https://github.com/chasef07/odn/commit/b3d12d285b6666ee4d25dd83a2e9e8c9dd1894cd))
* update customer email lifecycle ([#156](https://github.com/chasef07/odn/issues/156)) ([1d82afa](https://github.com/chasef07/odn/commit/1d82afa2cb2b1c6cf543f01cc59e951c2735d75f))


### Bug Fixes

* **admin:** do not double the period after Stripe's refund error ([3c09d44](https://github.com/chasef07/odn/commit/3c09d446be6f6730ece10ea22d33eddb20d7a286))
* **admin:** keep the refund reservation when the Stripe outcome is unknown ([7015b7e](https://github.com/chasef07/odn/commit/7015b7ea90a5152fb6f58a6c547f6d06b10272cb))
* **admin:** name the customer export with todayET ([d9aabf8](https://github.com/chasef07/odn/commit/d9aabf81eeae00c0185905f3ac0f07f8072366a4))
* **admin:** parse the customer-key birth date with parseDateOnly ([f63bbcf](https://github.com/chasef07/odn/commit/f63bbcfec8d22b44920a4c1a996f053c565c5691))
* **admin:** record only a refund whose Stripe status says it settles ([2d3d545](https://github.com/chasef07/odn/commit/2d3d545df2147943c28da63daec4bfc20ca3fb52))
* **admin:** refuse an APPROVED or unknown target in changeSubmissionStatus ([0925d42](https://github.com/chasef07/odn/commit/0925d42e902fb71d231fc2eddf788f51f7d3af48))
* **admin:** refuse an evaluation or edited date before 1900 and set min on admin date fields ([f15a030](https://github.com/chasef07/odn/commit/f15a030f8095d89e839a940a31044a929f5b0121))
* **admin:** refuse reversed absence dates in admin edits ([a154710](https://github.com/chasef07/odn/commit/a154710afaddc235358f384f5de8a0c748b1614c))
* **admin:** refuse reversed absence dates in admin edits ([3923fdf](https://github.com/chasef07/odn/commit/3923fdf7212086094186c14c3f63746502d11337))
* **admin:** release a refund reservation only to a status a deny starts from ([77a6d11](https://github.com/chasef07/odn/commit/77a6d11ce0c75034114c61980c9b9c87e9421734))
* **admin:** render the search type label on the server ([5ae9a05](https://github.com/chasef07/odn/commit/5ae9a0560e6d7442f2f414d06cb5305c698f4379))
* **admin:** report a refund another run recorded, and show a non-string override target as JSON ([c66be34](https://github.com/chasef07/odn/commit/c66be3416adcb8456171c91c30a74ac5822a67ba))
* **admin:** send one denial email when two runs settle one reserved refund ([ed54260](https://github.com/chasef07/odn/commit/ed54260c0505dd3eb8bfe55dae21a0f0141a1f73))
* **admin:** settle a reservation by the payment intent's refunds and finish the denial ([7efdbfd](https://github.com/chasef07/odn/commit/7efdbfd9364a245c130d4542c2fd44658a6772fe))
* **admin:** show Working as soon as a data agent question is sent ([2098b3a](https://github.com/chasef07/odn/commit/2098b3ac3d4524a7a0034d2c6f46d452d27b0a92))
* **admin:** stop nesting the email link inside the search result card link ([efa26cd](https://github.com/chasef07/odn/commit/efa26cd11824441f10ef323ce858d5b7ba43785e))
* **admin:** stop nesting the email link inside the search result card link ([084acaa](https://github.com/chasef07/odn/commit/084acaad3d615c675c5c103c8e695fea9117acea))
* **admin:** surface dashboard count failures instead of showing zero ([9931437](https://github.com/chasef07/odn/commit/9931437e8c8d95197a42249ceac0809cee9c70b7))
* **analytics:** key friends and family customers by national phone digits ([152008a](https://github.com/chasef07/odn/commit/152008a331dca2faded373000d25fb4a1690ebaf))
* **auth:** store the user id as the credential account_id ([26b8f3f](https://github.com/chasef07/odn/commit/26b8f3f69a274fff3224520dafbe90950bd849b8))
* **auth:** store the user id as the credential account_id ([c505623](https://github.com/chasef07/odn/commit/c505623968dfddd024beca7c4ded057960052d27))
* **check:** act on review findings for the gate and guide ([3dc23bc](https://github.com/chasef07/odn/commit/3dc23bc4ded893d46ef5de1cb906d8ab3c5d02b3))
* **check:** anchor the mutant harness alias scan and refuse a remote TEST_DATABASE_URL ([5344c2a](https://github.com/chasef07/odn/commit/5344c2a790aca2be09e8de29d7c2adda1817f177))
* **check:** close doc-reference and comment-check gaps from review ([ae2c654](https://github.com/chasef07/odn/commit/ae2c65414da6e78d05d22862b6dd3e9a79386e07))
* **checkout:** generate a unique pending payment intent per temporary submission ([a9127e5](https://github.com/chasef07/odn/commit/a9127e52f44f153e6c91e697ec523bd346eccb34))
* **checkout:** refuse checkout without the terms and accuracy consent ([5ec705e](https://github.com/chasef07/odn/commit/5ec705e4204173bf829f468c71ddc4ce250c3d02))
* **checkout:** refuse checkout without the terms and accuracy consent ([d5b2945](https://github.com/chasef07/odn/commit/d5b294538751a9484d3f9a3b664ef17e635b2524))
* **check:** stop check-db-mutants on SIGINT/SIGTERM and default --out to a unique path ([992543a](https://github.com/chasef07/odn/commit/992543aadc3668fbc11518a7dbafdaff518cc3bb))
* **check:** stop check-db-mutants on SIGINT/SIGTERM and give --out a unique default ([37bd747](https://github.com/chasef07/odn/commit/37bd7479f20015d7215db57742ed3302dc2d66d6))
* **check:** treat only a missing base file as new, and fail on any git error ([9b00876](https://github.com/chasef07/odn/commit/9b0087683c2236a0db6ef5d1bd70bda254fd2cf1))
* **css:** limit Tailwind source scanning to src ([c31dbe0](https://github.com/chasef07/odn/commit/c31dbe00dea1e8c02ac2ee25b3108bd792570e8b))
* **css:** limit Tailwind source scanning to src ([6827b4f](https://github.com/chasef07/odn/commit/6827b4f91aa501651de6e702a349667746baf2c5))
* **dates:** close the inline-config, date-lint and year-floor gaps from the [#25](https://github.com/chasef07/odn/issues/25) review ([9d45d3a](https://github.com/chasef07/odn/commit/9d45d3a8b7d7b380db46b2edbd137713d9210362))
* **dates:** count month lengths by hand, clamp addMonthsUTC and refuse a bad evaluation date ([407dc81](https://github.com/chasef07/odn/commit/407dc81de375406566aef7d2564de35b0349e4d0))
* **db:** add the account and user columns better-auth writes ([94ec283](https://github.com/chasef07/odn/commit/94ec283aaf36baf4027047de6dbc8f2ee9b29b7c))
* **db:** add the verifications table and backfill account created_at ([3726505](https://github.com/chasef07/odn/commit/37265052bba1b97e58a4c2732b56d777b4e94645))
* **db:** guard every delete-all function on the connected database name ([0bdd71a](https://github.com/chasef07/odn/commit/0bdd71a4281d90a51d7f6d17ec745cb871c3a689))
* **db:** lex double-quoted identifiers, identifier dollar signs and CR line ends ([4ec8439](https://github.com/chasef07/odn/commit/4ec8439364c69c7647715354d8c644d7d61681ad))
* **db:** listen for client errors during a transaction and log idle failures by message and code ([2acb7e5](https://github.com/chasef07/odn/commit/2acb7e55ec1395bc5e413c2d0a1f952a8a90746e))
* **db:** make insert() and set() throw on a key outside the descriptor ([df570da](https://github.com/chasef07/odn/commit/df570da53e2ceb7dccbefa19ae442b5095c774d3))
* **db:** make insert() and set() throw on a key outside the descriptor ([6fb8bd9](https://github.com/chasef07/odn/commit/6fb8bd9d281458bbcda7f6f2f9a92ace464f6587))
* **db:** map denial reasons that differ from a choice only by case or spacing ([9afd8bf](https://github.com/chasef07/odn/commit/9afd8bfd54fed5ccc5a64e207a5f5af1dead2ec1))
* **db:** pin standard_conforming_strings on for each migration file ([5984c78](https://github.com/chasef07/odn/commit/5984c788a4365cf7431d4a1ada415f72c79f8497))
* **db:** pin standard_conforming_strings on for each migration file ([1fdfd6f](https://github.com/chasef07/odn/commit/1fdfd6fe8e3da212f5f56b0ea6156db4b25248ad))
* **db:** print the host and port pg resolves before a wipe ([aadc0d1](https://github.com/chasef07/odn/commit/aadc0d193065b1250fb8e73a999ead1d73b81e63))
* **db:** read backslash escapes in E'' strings when looking for transaction control ([76d8e0d](https://github.com/chasef07/odn/commit/76d8e0db15d8ac9e67416630825fd45e04dfe64a))
* **db:** refuse COMMIT behind nested comments and add the better-auth columns ([fdd22c5](https://github.com/chasef07/odn/commit/fdd22c5c961cc625b994819e340e6acd61d54ed4))
* **db:** refuse migration files with an upper-case .SQL extension ([6e2e3d2](https://github.com/chasef07/odn/commit/6e2e3d23ae9884a443b6a31d38719f61d26864df))
* **db:** reject a nested transaction that starts beside an open sibling ([67ec4a9](https://github.com/chasef07/odn/commit/67ec4a96ddb5bfe6d7fda0d138316a0f03c3bb3b))
* **db:** reject sibling nested transactions and pin the kernel contract ([687c797](https://github.com/chasef07/odn/commit/687c797ddfa14ed12b5b8eacce73239228337f19))
* **db:** run every kernel query in the extended protocol so text carries one statement ([17626c1](https://github.com/chasef07/odn/commit/17626c1ba102895aac1e2c1939256081661061a3))
* **db:** send ReadyForQuery only after Sync from the PGlite test database ([70adefc](https://github.com/chasef07/odn/commit/70adefcbbb253b9b443387adcc22b76ad3c22090))
* **db:** send ReadyForQuery only after Sync from the PGlite test database ([ad3c673](https://github.com/chasef07/odn/commit/ad3c673da7aea834dcc9cda30f1d8a0fb8d09e1c))
* **db:** strip nested block comments before the transaction check ([fa54aa5](https://github.com/chasef07/odn/commit/fa54aa5587980d6e02bab780b201f9b26523b892))
* **db:** survive a dropped transaction connection and tighten the kernel contract ([12fa4be](https://github.com/chasef07/odn/commit/12fa4befd70b90e61c74af501a9a9eeeb3273e1d))
* **docs:** write row constructor without a hyphen so the Tailwind scan does not crash the build ([3a0dc22](https://github.com/chasef07/odn/commit/3a0dc2272469bb6f11d1359ec3188fc719c04e50))
* **email:** retry Resend rate limits before failing a send ([#58](https://github.com/chasef07/odn/issues/58)) ([1c695e4](https://github.com/chasef07/odn/commit/1c695e475841f43e7815308d468e615ac81de4c0))
* **env:** act on verifier findings for the env boundary ([db82260](https://github.com/chasef07/odn/commit/db822608ee38e27ceda84868607f70fe1d1529c2))
* **env:** act on verifier findings for the env boundary ([a5ab3ec](https://github.com/chasef07/odn/commit/a5ab3ec86b70e8b3469d2dd44802afc1782af833))
* **i18n:** keep the title separator and brand names in Spanish ([a4f2724](https://github.com/chasef07/odn/commit/a4f2724a317b267302281f48228ff433af84388c))
* **intake:** accept null in optional step fields ([8a3de9c](https://github.com/chasef07/odn/commit/8a3de9c18d3858b36c6786a1a2bd4b638cb667a6))
* **intake:** block at checkout what main blocked, log one JSON line per verdict ([5e7eac6](https://github.com/chasef07/odn/commit/5e7eac64bd9e93b40a65d5948341f951713409cc))
* **intake:** block at checkout what main blocked, whatever the flag ([ceeb4fa](https://github.com/chasef07/odn/commit/ceeb4faee33c794feb739a59cd2a1fcdd23ae8d0))
* **intake:** clarify pre-approval on congratulations page ([9e5a2f9](https://github.com/chasef07/odn/commit/9e5a2f92a7a124a0c5ed91d506e106c379beab91))
* **intake:** clarify pre-approval on congratulations page ([6f8a5fa](https://github.com/chasef07/odn/commit/6f8a5fa78bf9dac73fc15183250b29860fc76802))
* **intake:** count absence days with inclusiveDayCount ([14c3b31](https://github.com/chasef07/odn/commit/14c3b315365817b8fdef3ead001c3cc42889cbcc))
* **intake:** keep customer data out of rule messages and loosen the name rule ([6d2ffb9](https://github.com/chasef07/odn/commit/6d2ffb94409f0fe5418a4251f00e551996b5bfc9))
* **intake:** send a failing draft back to its step before payment ([fd7453d](https://github.com/chasef07/odn/commit/fd7453d59296c7ecd029ef2d7ec6632bb700ceb7))
* **intake:** store only what the draft's steps collect, normalized ([ffdefc0](https://github.com/chasef07/odn/commit/ffdefc09af7840b07d0d0a4d6d6a0ef6341877cc))
* **lint:** close the cheap lifecycle-owner gaps and list the rest ([8bad10a](https://github.com/chasef07/odn/commit/8bad10a24bb0f887ae6b775b01d5499ac2642b7c))
* **lint:** flag quoted aliases, spaced schema dots, star, TRUNCATE, row constructors and IS DISTINCT FROM in sms-lifecycle-owner ([4db8b6e](https://github.com/chasef07/odn/commit/4db8b6eea53c48204120478753094af9f6143d3c))
* **lint:** ignore inline ESLint config and name each file-scoped exception ([19d2d1b](https://github.com/chasef07/odn/commit/19d2d1b1fcddfe2edaf410a89865c0dc3670c06e))
* **lint:** let deleteEveryRow take the submissions descriptor ([3f970b0](https://github.com/chasef07/odn/commit/3f970b06e475faa59d0954debb96c643d0d55c42))
* **lint:** read SQL past strings, comments and subqueries in lifecycle-owner ([eaef947](https://github.com/chasef07/odn/commit/eaef947b64e511bdf9fa7265b1bc3caf98a58ff9))
* **lint:** read SQL past strings, comments and subqueries in sms-lifecycle-owner ([561f655](https://github.com/chasef07/odn/commit/561f6554ada036ed48610f74662f3283d211925a))
* localize payment network errors ([495f0d4](https://github.com/chasef07/odn/commit/495f0d4f1a70102c68a24d65280a18ce3455ea66))
* **migrate:** reset the session before each migration file ([5cba990](https://github.com/chasef07/odn/commit/5cba99010dfc216bdb5a8fa7229c3deedc2ed9ed))
* **migrate:** reset the session before each migration file ([0b76233](https://github.com/chasef07/odn/commit/0b76233eac4c229e813920c62c741eb8b416bda2))
* move production database off Prisma Postgres to Cloud SQL ([#170](https://github.com/chasef07/odn/issues/170)) ([38ebb9b](https://github.com/chasef07/odn/commit/38ebb9bb1111591fe85dc323429847b210b79900))
* normalize support ticket phone search ([638f8a2](https://github.com/chasef07/odn/commit/638f8a22fe4c8b7413242d5a3231fee6025086b1))
* **phone:** treat a leading +1 as the US country code ([dfc1dd4](https://github.com/chasef07/odn/commit/dfc1dd45019ae21f612115fb799a2c28e23a93fd))
* point approval email to SMS support and clarify privacy line ([#165](https://github.com/chasef07/odn/issues/165)) ([5ea791c](https://github.com/chasef07/odn/commit/5ea791cc9c953e6e259c4db95813df8a4fe7019b))
* remove leftover inline Stripe instantiation in webhook route ([91655ca](https://github.com/chasef07/odn/commit/91655ca310803e42016655a049816838e2be7391))
* replace support job runner with submission search ([8fe957f](https://github.com/chasef07/odn/commit/8fe957fda02866f2a9ea70ca452021da0c8b17a5))
* replace support job runner with submission search ([4f5d249](https://github.com/chasef07/odn/commit/4f5d24992ce916ffb31acf76826476d50f7e1475))
* **review:** format saved dates through parseDateOnly ([1c4a85f](https://github.com/chasef07/odn/commit/1c4a85f43c7ece5ac82892896355855f9455137e))
* send coupon users directly to start ([#158](https://github.com/chasef07/odn/issues/158)) ([cfeec24](https://github.com/chasef07/odn/commit/cfeec24d9516e50d4754e11bbcc196732d6385c7))
* show admin portal times in Eastern Time ([#160](https://github.com/chasef07/odn/issues/160)) ([008de6a](https://github.com/chasef07/odn/commit/008de6ad42ff56d7cf0f5fca5ed0d10ac0294f73))
* show correct absence dates on review page outside US timezones ([#166](https://github.com/chasef07/odn/issues/166)) ([8b92d02](https://github.com/chasef07/odn/commit/8b92d02795d7a1baba7e4c3a7988bcd76fbd8708))
* **sms-support:** let a take-over abandon a job stuck in COMMITTING ([f67ae86](https://github.com/chasef07/odn/commit/f67ae86af566b6e7d301c6092552107824077158))
* **sms-support:** let a take-over abandon a job stuck in COMMITTING ([84ce99d](https://github.com/chasef07/odn/commit/84ce99d3b6a60e7b9ecd04e1288576c76efad151))
* **sms:** clear denialNote when the support automation clears denialReason ([37d5748](https://github.com/chasef07/odn/commit/37d57489836b3d7a573ab2543ff65be8b14b8f30))
* **sms:** ignore failed conversation messages ([a304678](https://github.com/chasef07/odn/commit/a3046783aaa03fece51fac32872c5fdd89a5a7ac))
* **sms:** move the ticket and queue the retry job in one transaction ([9c3fbeb](https://github.com/chasef07/odn/commit/9c3fbebf34348396be269dac0989898cbfaa92f0))
* **sms:** pin conversation writes to the status they read and take tickets over atomically ([2a986a2](https://github.com/chasef07/odn/commit/2a986a2087e40a4a628d23b3b810beb7063342c7))
* **sms:** safely associate support tickets ([94e6d9b](https://github.com/chasef07/odn/commit/94e6d9b2c081014ec5f55be42a903618059a0c35))
* **sms:** safely associate support tickets ([2accf61](https://github.com/chasef07/odn/commit/2accf610feb5c011af313a2610e67c8c1bb56f70))
* **sms:** update support footer wording ([f544860](https://github.com/chasef07/odn/commit/f5448605f8f2cebe13e7d77ba86648b301134153))
* **sms:** update support footer wording ([d61562c](https://github.com/chasef07/odn/commit/d61562c9ef7fb9e01acfd4e983310cda0b51be02))
* Spanish titles keep separator and brand names; admin search renders its label on the server ([103cb1f](https://github.com/chasef07/odn/commit/103cb1fa78abe29774af94b056ab1e56aa276860))
* **test:** accept only a localhost database ending in _test for TEST_DATABASE_URL ([861c00b](https://github.com/chasef07/odn/commit/861c00bee5f2fa84bc1bf5ebf2e235d6150e129a))
* **test:** guard TEST_DATABASE_URL by the host and database pg connects to ([e6637ba](https://github.com/chasef07/odn/commit/e6637baef7350b529c352f302cef0c689fae84f5))
* track doctor10 in friends and family analytics ([#159](https://github.com/chasef07/odn/issues/159)) ([1e730f8](https://github.com/chasef07/odn/commit/1e730f8056dedbe17e0ebe24940b90cb86e0619d))
* use Platinum Health Clinic contact details ([c1ccdd3](https://github.com/chasef07/odn/commit/c1ccdd3a09d778f0df083c864ecf866e347c66c5))
* **webhooks:** make the Stripe submission insert idempotent per payment intent ([8768617](https://github.com/chasef07/odn/commit/8768617d2f88d2b74f974d802a1bea41f668922b))
