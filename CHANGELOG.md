# Changelog

Toutes les évolutions notables de ce projet sont documentées dans ce fichier.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le
versionnement suit [Semantic Versioning](https://semver.org/lang/fr/).

## Non publié — ADR-0197 M05

- Compte registered : restauration standalone, pont de déconnexion iframe, aperçu et harness simulés ; recette transversale locale à exécuter. Aucune migration après 0178 ni publication.

## [0.56.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.55.0...v0.56.0) (2026-12-17)


### Features

* **liens:** refonte du menu, identification, confidentialite et donnees dynamiques ([#377](https://github.com/RINOHeinrich1/onir-cms/issues/377)) ([4203ec6](https://github.com/RINOHeinrich1/onir-cms/commit/4203ec687b83368ff5b3642f4f3205c39e1b9925))

## [0.55.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.54.1...v0.55.0) (2026-12-17)


### Features

* **search-v4:** classification dynamique, UI classe et recherche hybride ([#375](https://github.com/RINOHeinrich1/onir-cms/issues/375)) ([7f2673f](https://github.com/RINOHeinrich1/onir-cms/commit/7f2673f31decc42b7022cc1aa7f156536e99a346))

## [0.54.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.54.0...v0.54.1) (2026-12-16)


### Bug Fixes

* **search-v3:** filtres fiables, réparation détaillée et contrat explicite ([#373](https://github.com/RINOHeinrich1/onir-cms/issues/373)) ([a166ddb](https://github.com/RINOHeinrich1/onir-cms/commit/a166ddb057534aa2c483009085720d37f4ede3ce))

## [0.54.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.53.0...v0.54.0) (2026-12-16)


### Features

* **search:** Search V3 + Search V2.1/V2.2 (multi, fuzzy, échantillons, budgets) ([#367](https://github.com/RINOHeinrich1/onir-cms/issues/367)) ([61d7324](https://github.com/RINOHeinrich1/onir-cms/commit/61d7324487350aaee74d8602d6e96ed41e40caca))

## [0.53.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.52.0...v0.53.0) (2026-12-16)


### Features

* utilisateurs inscrits par application, historique template et renommage app_users ([#363](https://github.com/RINOHeinrich1/onir-cms/issues/363)) ([0107faf](https://github.com/RINOHeinrich1/onir-cms/commit/0107fafb9227ff1b41680162c9107cfc66e5c9e9))

## [0.52.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.51.0...v0.52.0) (2026-12-15)


### Features

* **ui:** charte ONIR v2.2 back-office, combos personnalisés et configuration statique/dynamique ([#361](https://github.com/RINOHeinrich1/onir-cms/issues/361)) ([32bfbac](https://github.com/RINOHeinrich1/onir-cms/commit/32bfbacdfeca5e096f0b36c158485d4bc12ba5f3))

## [0.51.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.50.0...v0.51.0) (2026-12-15)


### Features

* **standalone+ui:** utilisateurs, déploiement standalone iframe et CORS ([#359](https://github.com/RINOHeinrich1/onir-cms/issues/359)) ([e61ff34](https://github.com/RINOHeinrich1/onir-cms/commit/e61ff3494b4a79318d52ced0e0b06ad7840c42b4))

## [0.50.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.49.0...v0.50.0) (2026-12-15)


### Features

* **templates:** édition IA guidée par l’inspecteur V2 ([#357](https://github.com/RINOHeinrich1/onir-cms/issues/357)) ([9b07864](https://github.com/RINOHeinrich1/onir-cms/commit/9b07864311e9203756691fe25149fad4dd8c064a))

## [0.49.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.48.0...v0.49.0) (2026-12-14)


### Features

* **prod:** backup DB before migration and archive import flag ([#355](https://github.com/RINOHeinrich1/onir-cms/issues/355)) ([70337be](https://github.com/RINOHeinrich1/onir-cms/commit/70337be81c220d509b04e596bd6f7e1cd8b379b8))

## [0.48.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.47.0...v0.48.0) (2026-12-14)


### Features

* **chatbot-bundle:** portabilité, archives et expérience de données ([#353](https://github.com/RINOHeinrich1/onir-cms/issues/353)) ([9980975](https://github.com/RINOHeinrich1/onir-cms/commit/998097556bc981263fef5b2bb119e4aa55d389c7))

## [0.47.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.46.0...v0.47.0) (2026-12-09)


### Features

* **ai:** report granular operation usage ([018abba](https://github.com/RINOHeinrich1/onir-cms/commit/018abba6a2bb0609dd1751e52f1902b1b120b0ac))
* **cache:** add canonical fiche model cache with warm-up ([9d207e0](https://github.com/RINOHeinrich1/onir-cms/commit/9d207e0430586617f76f625ee0f2f6e6c23084f0))
* **chat:** add final source selection for unified replies ([9b30316](https://github.com/RINOHeinrich1/onir-cms/commit/9b30316a4aeab08ac20b0f4cfaa24fdf938cc611))
* **chat:** add message idempotency key and reply linkage ([f37ffd3](https://github.com/RINOHeinrich1/onir-cms/commit/f37ffd3a219d04c71728cc7dc2791f9e2f24fcea))
* **chat:** compose nested conversation sources ([60c4fc7](https://github.com/RINOHeinrich1/onir-cms/commit/60c4fc71cd99eacb901626b3591723cd3423dee2))
* **chat:** defer optional retrieval after response ([cfabbe4](https://github.com/RINOHeinrich1/onir-cms/commit/cfabbe4d5d8163603982437a4afefcc0b9024018))
* **chat:** defer publication of optional sources ([41f0d21](https://github.com/RINOHeinrich1/onir-cms/commit/41f0d2172d4a8818574de9fa60e015c46c5a3ae5))
* **chat:** enforce field usage policies for conversation sources ([c323b01](https://github.com/RINOHeinrich1/onir-cms/commit/c323b013e7a705dc33e848c9d759386b73258bd1))
* **chat:** formulate tool facts instead of static replies ([2e197d4](https://github.com/RINOHeinrich1/onir-cms/commit/2e197d486897a21c94807b42993483b47a85a98e))
* **chat:** resolve generic fiche resources ([88560c9](https://github.com/RINOHeinrich1/onir-cms/commit/88560c9d0cb6f3716710661758d41061024c63c7))
* **config:** make web import limits configurable ([ca0e030](https://github.com/RINOHeinrich1/onir-cms/commit/ca0e0301b7bf71664a3ab32c1d32a67c511b9881))
* **data:** allow deleting custom fiche models ([b280340](https://github.com/RINOHeinrich1/onir-cms/commit/b280340fe12304cc657dfdbc67a297f4670d073d))
* **data:** centralize model settings under data ([6df293e](https://github.com/RINOHeinrich1/onir-cms/commit/6df293eea3dd2505af906bff5c2b7dfcfe17fd2c))
* **data:** consolidate leads into data page ([27db551](https://github.com/RINOHeinrich1/onir-cms/commit/27db551ce7f004383db7f0ef16ec2b5dcded6e79))
* **data:** export and import fiche model bundles ([3d2fa04](https://github.com/RINOHeinrich1/onir-cms/commit/3d2fa04b96b4a3a8dd4e63d9182d0002f28636a7))
* **data:** render fiches as responsive sheets ([54e86cf](https://github.com/RINOHeinrich1/onir-cms/commit/54e86cf0c36afcf61c473cc1564ea93831302bb1))
* **data:** select index fields with searchable tag input ([60d7561](https://github.com/RINOHeinrich1/onir-cms/commit/60d7561143d5e89d2ea313aaefe7983cbd380c95))
* **files:** harmonize native file constraints ([9cb241d](https://github.com/RINOHeinrich1/onir-cms/commit/9cb241d793693df2fc91dc67f1bd0b14cb1a385b))
* **immersive:** migrate to unified sources ([61f999c](https://github.com/RINOHeinrich1/onir-cms/commit/61f999cf888da3985be90bcbaeb5f463b224adde))
* **migration:** add controlled legacy source conversion planner ([2693797](https://github.com/RINOHeinrich1/onir-cms/commit/26937978896665e5e2f0c5ffb2edc5a7d8653eb8))
* **migration:** allow approved materialization of empty knowledge selections ([2f04752](https://github.com/RINOHeinrich1/onir-cms/commit/2f0475261cf60560264a9890e45f26ea63447f07))
* **notifications:** route fiche activity to data views ([1569a72](https://github.com/RINOHeinrich1/onir-cms/commit/1569a729dd447971bfd71fbef77ef0d957af530a))
* **restitution:** render generic conversation sources in public hosts ([67f4463](https://github.com/RINOHeinrich1/onir-cms/commit/67f446325f999956652099526646f3484b1080cd))
* **retrieval:** clarify search modes and preview search v2 ([2207cb6](https://github.com/RINOHeinrich1/onir-cms/commit/2207cb6acff32db520c013598016fd56c2dc36c1))
* **scaffolds:** render unified conversation sources ([c74b5e2](https://github.com/RINOHeinrich1/onir-cms/commit/c74b5e2cdd0e8a7411f0d3d6d2f4761025585c7c))
* **search-v2:** add bounded AI planning and repair ([f4ef43c](https://github.com/RINOHeinrich1/onir-cms/commit/f4ef43c425fb49fd2184e270631340eb18806754))
* **search-v2:** add bounded domain contracts and validation ([b3f2db3](https://github.com/RINOHeinrich1/onir-cms/commit/b3f2db313e87ed0fea5892de608dd33b8f9d9ac2))
* **search-v2:** add bounded multitenant postgres reader ([3a66d5e](https://github.com/RINOHeinrich1/onir-cms/commit/3a66d5e206523f94e08fa2b3be2d248234431e4e))
* **search-v2:** compile bounded plans to parameterized SQL ([d895eb5](https://github.com/RINOHeinrich1/onir-cms/commit/d895eb58a00737197d0c9dfd63cd6bce0f9c04f3))
* **search-v2:** enforce explicit source policy and pilot guards ([6405967](https://github.com/RINOHeinrich1/onir-cms/commit/64059671608b2021148c3bfe74983cd8e71401a2))
* **search-v2:** finalize D2 admin guards and phase traces ([e9e66dd](https://github.com/RINOHeinrich1/onir-cms/commit/e9e66dd20a30506a7d22eccaf02b29f9cad530f5))
* **search-v2:** wire guarded pilot into conversation runtime ([1212ad0](https://github.com/RINOHeinrich1/onir-cms/commit/1212ad04c429c3ecb97824dff668756746db0e24))
* **starter:** migrate message sources rendering ([7c29344](https://github.com/RINOHeinrich1/onir-cms/commit/7c29344fb386f9119af4c0e2a6f4b428db51bf0e))
* **template:** adapt immersive contracts to fiche sources ([3715bbf](https://github.com/RINOHeinrich1/onir-cms/commit/3715bbf25b7cd8a9556c513b0af8fef3cc4777ae))
* **templates:** add declarative fiche conditions ([584cb5c](https://github.com/RINOHeinrich1/onir-cms/commit/584cb5ceac035bff45f399dad83090fb6c027ad5))
* **templates:** add fiche-backed dynamic template data ([a388af0](https://github.com/RINOHeinrich1/onir-cms/commit/a388af0108d0dbdbdf77163530b184640ac3842d))
* **templates:** add revision conflict reload ([77a9eb6](https://github.com/RINOHeinrich1/onir-cms/commit/77a9eb697cd1d93930f76ad6b1419b2ae61b8526))
* **templates:** add visual fiche mapping editor ([c1244ac](https://github.com/RINOHeinrich1/onir-cms/commit/c1244ac539d178878cb0dd7ba1e3edca4a4fa8bf))
* **templates:** configure fiche-backed template data ([f194ff8](https://github.com/RINOHeinrich1/onir-cms/commit/f194ff8017633f7874be8966fb961723678ebfd7))
* **templates:** guard fiche binding publication by revision ([25007c6](https://github.com/RINOHeinrich1/onir-cms/commit/25007c61c93cc62752329555dad2c865e377a99b))
* **templates:** preview fiche-backed template data ([8537b02](https://github.com/RINOHeinrich1/onir-cms/commit/8537b02ca1a332358bcb7d20c21516f79024473c))
* **templates:** support projection index mapping ([fca8dcb](https://github.com/RINOHeinrich1/onir-cms/commit/fca8dcb9c916db2e0ddd8bffd6d1413999d54374))
* **ui:** improve reply length input with range and presets ([24fcca3](https://github.com/RINOHeinrich1/onir-cms/commit/24fcca3cb01dd0eb8e6bcb31b29eea9f980deb00))
* unify data runtime, fiche management and data UI ([#346](https://github.com/RINOHeinrich1/onir-cms/issues/346)) ([ce3bfb0](https://github.com/RINOHeinrich1/onir-cms/commit/ce3bfb07a7be0b81c6465fff124a1e06d24e38c1))


### Bug Fixes

* **cache:** prevent stale fill with transactional revisions ([12246d4](https://github.com/RINOHeinrich1/onir-cms/commit/12246d4cdf870485c9e690637ba7a13975ac738a))
* **cache:** subscribe and publish after redis readiness ([0f4a9c7](https://github.com/RINOHeinrich1/onir-cms/commit/0f4a9c72fa18d109c4b022184295d8d6f9dab5a6))
* **chat:** disable reasoning for final source envelope ([33ee2b6](https://github.com/RINOHeinrich1/onir-cms/commit/33ee2b6c9aa4e7c713ae9cc9f504582421e4c4d2))
* **chat:** gate template fallback and remove truncated visitor replies ([5a74716](https://github.com/RINOHeinrich1/onir-cms/commit/5a747165797a1291fa5ff4854113b375eed99955))
* **chat:** include updated messages in polling ([278ba73](https://github.com/RINOHeinrich1/onir-cms/commit/278ba736c81a9f996c22fe567fc01b6978364356))
* **chat:** load attachments for idempotent reply ([8fd1e9e](https://github.com/RINOHeinrich1/onir-cms/commit/8fd1e9ebb81b74f13d6417aa2a4ad91e7fb19a0a))
* **chat:** match partial idempotency unique index ([edf5b9d](https://github.com/RINOHeinrich1/onir-cms/commit/edf5b9d04caa88af1bb56d417fe975750a37c3d5))
* **chat:** prevent truncated replies and unjustified fallback ([08f77ce](https://github.com/RINOHeinrich1/onir-cms/commit/08f77cea0fc783def8a16ee44d3ef1282047a882))
* **chat:** retry truncated plain final replies once ([51e30e5](https://github.com/RINOHeinrich1/onir-cms/commit/51e30e565ea43edd508717dec3d64f1939fc9cbb))
* **chat:** retry truncated source replies with bounded headroom ([9a8faa8](https://github.com/RINOHeinrich1/onir-cms/commit/9a8faa8cd5723799c230cf1c75d66ca50479e6b3))
* **chat:** reuse idempotency key on network retry ([bd5ae7d](https://github.com/RINOHeinrich1/onir-cms/commit/bd5ae7df7cb8c988c0affc269c01b032d8f71c0d))
* **chat:** stabilize source runtime and host sync ([077ab1c](https://github.com/RINOHeinrich1/onir-cms/commit/077ab1cdd0cfc0e36327c60721e2dc9bad79252e))
* **chat:** suppress truncated outputs from tool loop ([36084a6](https://github.com/RINOHeinrich1/onir-cms/commit/36084a69d770768a35512974cae24aecc267ad2e))
* **config:** align reply max tokens constraint with domain ([1afdefb](https://github.com/RINOHeinrich1/onir-cms/commit/1afdefbfb741396dd0dc009b376819d74b4a93dd))
* **config:** guard repository writes against historical snapshots ([16ad8a8](https://github.com/RINOHeinrich1/onir-cms/commit/16ad8a8179ed36cc13696cdacb11089ac22a33d8))
* **config:** persist reply max tokens ([15fe56a](https://github.com/RINOHeinrich1/onir-cms/commit/15fe56af2e011c948c18acb624db91f18d352a86))
* **config:** reject historical chatbot config persistence ([df93bea](https://github.com/RINOHeinrich1/onir-cms/commit/df93bea5e2ce1de5fc00da50a46cfd0ff6aaed0c))
* **data:** consolidate fiche resources and web import settings ([e80d634](https://github.com/RINOHeinrich1/onir-cms/commit/e80d63460eadfca5269b84afa9b112b5abb5ff78))
* **data:** preserve nested form focus while editing ([8c61696](https://github.com/RINOHeinrich1/onir-cms/commit/8c616969e2d1ba86a4316fad1c858bac5184f878))
* **data:** raise open model menu above cards ([a05a761](https://github.com/RINOHeinrich1/onir-cms/commit/a05a761dfec05d946e44a6749f40719c030d91be))
* **fiches:** keep default model provisioning after legacy purge ([8954e1a](https://github.com/RINOHeinrich1/onir-cms/commit/8954e1a191588e6a289b1c1c98d66b0e9d2ea00c))
* **files:** allow native media preview without CSP regression ([b62794b](https://github.com/RINOHeinrich1/onir-cms/commit/b62794bba85937cbc3907e8f7c4f58d88cb7c306))
* **search-v2:** allow implicit policy and degrade truncated tool replies ([731d322](https://github.com/RINOHeinrich1/onir-cms/commit/731d32293a5ad677aab1374f8d7fcb9d9311eb5e))
* **search-v2:** guard deferred sources by targeted model lookup ([dc9665c](https://github.com/RINOHeinrich1/onir-cms/commit/dc9665c64df0743684b584b7b8b313e7e504fdf3))
* **template:** rebase Starter source renderer on 1.8.0 ([6fb5341](https://github.com/RINOHeinrich1/onir-cms/commit/6fb53415ef182b20baef7b3ea88d4fec8fa4e1e7))
* **templates:** accept migrated snapshots in preview ([d208ade](https://github.com/RINOHeinrich1/onir-cms/commit/d208ade3066c2b7cf3f1ae4618fb56ec13ed7958))
* **templates:** allow external image urls in projections ([787a210](https://github.com/RINOHeinrich1/onir-cms/commit/787a2104203b3f03f51dd297b00d9322b25ff9ba))
* **templates:** consolidate data bindings, resources and bundle import ([d3e4ad6](https://github.com/RINOHeinrich1/onir-cms/commit/d3e4ad69ae9b1d825f64edf624f41ba6270362cc))
* **templates:** expose index and number mapping options ([39d2f5a](https://github.com/RINOHeinrich1/onir-cms/commit/39d2f5a3e800cd9f4ca7548eb408b112136ee0c9))
* **templates:** keep focus while editing conditions ([4ee5423](https://github.com/RINOHeinrich1/onir-cms/commit/4ee5423b3fc160a9989150d70910c6ce3da6c4a4))
* **templates:** persist bindings and surface toast errors ([41e1371](https://github.com/RINOHeinrich1/onir-cms/commit/41e137181388803e36869dbfb7fd17e86145cec3))
* **template:** stabilize immersive 4.46 smoke and sources ([1540c07](https://github.com/RINOHeinrich1/onir-cms/commit/1540c07d698e2d03c8790d7ac11ff97d34962bc7))
* **templates:** use stable condition row keys ([e1bbaaa](https://github.com/RINOHeinrich1/onir-cms/commit/e1bbaaa3e5d6e5b7584bad6927a44eb7db371b57))
* **templates:** wait for fiche bindings before editor ([c699f7b](https://github.com/RINOHeinrich1/onir-cms/commit/c699f7bb5e5ece345384dff2c58a51415376bf29))
* **ui:** keep reply length controls inside mobile width ([b6c7eae](https://github.com/RINOHeinrich1/onir-cms/commit/b6c7eae9c2fdb0a6f8adcc8f22d2cfc3a7dc1741))
* **wizard:** add fiches from selected source models ([0b1e0c7](https://github.com/RINOHeinrich1/onir-cms/commit/0b1e0c74ade45e33fd3ce4e2b46ba87d6c8bb6d5))

## [0.46.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.45.0...v0.46.0) (2026-12-02)


### Features

* **internal:** ship conversation history and internal assistants ([ac15e62](https://github.com/RINOHeinrich1/onir-cms/commit/ac15e62e7ea6363111d2714154c6ae7977dc4541))

## [0.45.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.44.0...v0.45.0) (2026-12-02)


### Features

* **agent-beta:** ship assisted template editing ([1563820](https://github.com/RINOHeinrich1/onir-cms/commit/156382019ce452551ede05897edc1f24a304c660))

## [0.44.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.43.1...v0.44.0) (2026-11-25)


### Features

* **ai:** finaliser les usages IA, clusters et parcours chatbot ([#114](https://github.com/RINOHeinrich1/onir-cms/issues/114)) ([9baadbb](https://github.com/RINOHeinrich1/onir-cms/commit/9baadbb1db3f1ae6a18a2da531bee97c33e4f9f4))
* **ai:** profils de limites vivants ([#194](https://github.com/RINOHeinrich1/onir-cms/issues/194)) ([89bca86](https://github.com/RINOHeinrich1/onir-cms/commit/89bca8630f14ea6406b593a6f0f849608e105f62))
* **ai:** quotas, partage et offres plateforme ([#189](https://github.com/RINOHeinrich1/onir-cms/issues/189)) ([5db2ca7](https://github.com/RINOHeinrich1/onir-cms/commit/5db2ca780142338ee6d2ef299466b8cc8e95ea6b))
* API plateforme et quotas messages/stockage ([c04faa9](https://github.com/RINOHeinrich1/onir-cms/commit/c04faa9f73086f7867e3d85adad9ef9eddc2bdb3))
* **api-v1:** conversation et messages chatbot ([#187](https://github.com/RINOHeinrich1/onir-cms/issues/187)) ([55dee0b](https://github.com/RINOHeinrich1/onir-cms/commit/55dee0b2a350d6c0ae71e09239abce73e32150d7))
* **api:** API publique v1 et Swagger authentifié ([#82](https://github.com/RINOHeinrich1/onir-cms/issues/82)) ([8000ece](https://github.com/RINOHeinrich1/onir-cms/commit/8000ecea27c97d1432027933d6bb8f6afdc61413))
* **api:** clés API et recherche de fiches ([#51](https://github.com/RINOHeinrich1/onir-cms/issues/51)) ([7f36a9e](https://github.com/RINOHeinrich1/onir-cms/commit/7f36a9e0b8f4eb323e3355b61d570fa1489949fc))
* **assistant:** import de connaissances et sélection média ([#251](https://github.com/RINOHeinrich1/onir-cms/issues/251)) ([f9c9c2e](https://github.com/RINOHeinrich1/onir-cms/commit/f9c9c2ef1db1d6846577088c868868f4224bbc1a))
* **assistant:** livrer le builder IA et les améliorations de création ([#249](https://github.com/RINOHeinrich1/onir-cms/issues/249)) ([7fbca7c](https://github.com/RINOHeinrich1/onir-cms/commit/7fbca7c08c0ec0b256d771aa93e69f7ef4b39217))
* **brand:** replace header logo with ONIR CMS ([#20](https://github.com/RINOHeinrich1/onir-cms/issues/20)) ([631ee55](https://github.com/RINOHeinrich1/onir-cms/commit/631ee55e5a2ca1f2f4c412ab073c9133fbe30666))
* **chat:** add anonymous visitor identification mode ([#34](https://github.com/RINOHeinrich1/onir-cms/issues/34)) ([44a718b](https://github.com/RINOHeinrich1/onir-cms/commit/44a718b6009c7405a5b7ab0997f60e9f8899a080))
* chatbot config-only, résumés, audits et préparation production ([#109](https://github.com/RINOHeinrich1/onir-cms/issues/109)) ([bf5f68a](https://github.com/RINOHeinrich1/onir-cms/commit/bf5f68ab94bc821165dc198c67fd6beeb68aed46))
* **chatbot-ai:** préremplir les paramètres statiques du template ([#181](https://github.com/RINOHeinrich1/onir-cms/issues/181)) ([58dcb6e](https://github.com/RINOHeinrich1/onir-cms/commit/58dcb6e849e01b4c484cbcbd11213a3e26956f59))
* **chatbot:** actualiser les données existantes ([#143](https://github.com/RINOHeinrich1/onir-cms/issues/143)) ([c58cd4d](https://github.com/RINOHeinrich1/onir-cms/commit/c58cd4da0a2f1a19b8d7d6dcbc77a4370d15fda9))
* **chatbot:** afficher Terminer dès que la configuration est valide ([#141](https://github.com/RINOHeinrich1/onir-cms/issues/141)) ([d6fd921](https://github.com/RINOHeinrich1/onir-cms/commit/d6fd9214569d6e7e2a829493cc3ea06287f95272))
* **chatbot:** création assistée par IA ([#134](https://github.com/RINOHeinrich1/onir-cms/issues/134)) ([7b16dd9](https://github.com/RINOHeinrich1/onir-cms/commit/7b16dd9f6451b3b3a7ab2d0f36e7afc32598a134))
* **chatbot:** création atomique lien, configuration et connaissances ([#135](https://github.com/RINOHeinrich1/onir-cms/issues/135)) ([401f1a0](https://github.com/RINOHeinrich1/onir-cms/commit/401f1a095ce2bd7c8a3e040a4e44578f99f8f16c))
* **chatbot:** fallback heuristique à questions/réponses fermées ([#120](https://github.com/RINOHeinrich1/onir-cms/issues/120)) ([cd3c906](https://github.com/RINOHeinrich1/onir-cms/commit/cd3c906982b3219345de3c84b7c8097ca1fa1bd1))
* **chatbot:** missions, analyse d'intention et sources parallèles ([#211](https://github.com/RINOHeinrich1/onir-cms/issues/211)) ([056dc2e](https://github.com/RINOHeinrich1/onir-cms/commit/056dc2ef403120ba7eae7cb934df4fd618712b0e))
* **chatbot:** restaurer l'assistant IA sans legacy ([#175](https://github.com/RINOHeinrich1/onir-cms/issues/175)) ([2d509dc](https://github.com/RINOHeinrich1/onir-cms/commit/2d509dc45146b349f03e33832f62c0e920dbfc5c))
* **chatbots:** cartes de section homogènes ([#245](https://github.com/RINOHeinrich1/onir-cms/issues/245)) ([af4c2ff](https://github.com/RINOHeinrich1/onir-cms/commit/af4c2ff4d817e91ac882c2bbdae5ba8e13c63b07))
* **chatbots:** pages dédiées de configuration ([#226](https://github.com/RINOHeinrich1/onir-cms/issues/226)) ([1f6bd2f](https://github.com/RINOHeinrich1/onir-cms/commit/1f6bd2f287e58617f6351483df1de2ac0ada5395))
* **chatbots:** quotas de fiches et de tokens par chatbot ([#94](https://github.com/RINOHeinrich1/onir-cms/issues/94)) ([c038a4c](https://github.com/RINOHeinrich1/onir-cms/commit/c038a4c0ad272aecfbca8a07ec4c30fa80f45a0b))
* **chatbots:** rapprocher la page de la maquette ([#232](https://github.com/RINOHeinrich1/onir-cms/issues/232)) ([116d7e3](https://github.com/RINOHeinrich1/onir-cms/commit/116d7e3524d3c9afdad9c866e6374b53a51774ca))
* **chatbots:** sélection multiple et suppression groupée ([#157](https://github.com/RINOHeinrich1/onir-cms/issues/157)) ([011042d](https://github.com/RINOHeinrich1/onir-cms/commit/011042deffed55eac6fd0c2d7b81eca1b6267d6a))
* **chat:** longueur des réponses par chatbot ([#183](https://github.com/RINOHeinrich1/onir-cms/issues/183)) ([9f83dac](https://github.com/RINOHeinrich1/onir-cms/commit/9f83dacf1bad48f02bb9cd66dcf9fb5d50ff9fc9))
* **chat:** pièces jointes de prospection ([#39](https://github.com/RINOHeinrich1/onir-cms/issues/39)) ([5a3e4ad](https://github.com/RINOHeinrich1/onir-cms/commit/5a3e4ad244c82d14f09334fbb493dbbfd32e08d6))
* **ci:** ajouter Rapid Preprod ([#247](https://github.com/RINOHeinrich1/onir-cms/issues/247)) ([6194cd3](https://github.com/RINOHeinrich1/onir-cms/commit/6194cd3f79def8a2d32b456041c2e58299255daa))
* collecte semi-heuristique, fiches composées et UX de clôture ([#262](https://github.com/RINOHeinrich1/onir-cms/issues/262)) ([23fea92](https://github.com/RINOHeinrich1/onir-cms/commit/23fea92963cb10b5257e4c10be5787de8b2004b1))
* **compte:** paramètres regroupés dans le menu du profil ([#90](https://github.com/RINOHeinrich1/onir-cms/issues/90)) ([4f7a614](https://github.com/RINOHeinrich1/onir-cms/commit/4f7a61485c5a2b612e698d1b7c72156f7a9e0dd1))
* **connaissances:** cartes, détail et suppression groupée ([#151](https://github.com/RINOHeinrich1/onir-cms/issues/151)) ([139f003](https://github.com/RINOHeinrich1/onir-cms/commit/139f003bc38522fd2764c72cb71c84585b57028a))
* **connaissances:** filtre par portée ([#156](https://github.com/RINOHeinrich1/onir-cms/issues/156)) ([8a41236](https://github.com/RINOHeinrich1/onir-cms/commit/8a41236340713eb34201d2f91d4f03beaa0bbf9e))
* **conversations:** expérience chat, champs collectés et incidents ([#91](https://github.com/RINOHeinrich1/onir-cms/issues/91)) ([f2ed8cc](https://github.com/RINOHeinrich1/onir-cms/commit/f2ed8ccf62409c9cd75bf97d79f4604b2d1948c8))
* **conversations:** grouper l'inbox par chatbot ([#214](https://github.com/RINOHeinrich1/onir-cms/issues/214)) ([9e4dbeb](https://github.com/RINOHeinrich1/onir-cms/commit/9e4dbeb0969f7c2ac2c29be5e4104b999153c23f))
* **conversations:** inbox desktop et mobile ([#105](https://github.com/RINOHeinrich1/onir-cms/issues/105)) ([0a7edd7](https://github.com/RINOHeinrich1/onir-cms/commit/0a7edd767cf60fc3fa93f3dfce6ea56d690fe995))
* **conversations:** intervention humaine et opérateur chat ([#83](https://github.com/RINOHeinrich1/onir-cms/issues/83)) ([d4694b0](https://github.com/RINOHeinrich1/onir-cms/commit/d4694b067e26df18345c07947f90f63a748a7cf5))
* **dashboard:** alertes erreurs et expirations proches ([#173](https://github.com/RINOHeinrich1/onir-cms/issues/173)) ([7667c85](https://github.com/RINOHeinrich1/onir-cms/commit/7667c8573c3caed8b2a1d83282d92c85ca1f5d87))
* **db:** backfill des définitions de fiches ([#169](https://github.com/RINOHeinrich1/onir-cms/issues/169)) ([1ba82c0](https://github.com/RINOHeinrich1/onir-cms/commit/1ba82c07fe008011292b5a7e56431df704cea4e0))
* **db:** migration de masse des chatbots legacy ([#162](https://github.com/RINOHeinrich1/onir-cms/issues/162)) ([fd1bcf2](https://github.com/RINOHeinrich1/onir-cms/commit/fd1bcf2cd3de53b01c42668db73304b930400903))
* **domains:** séparer backoffice et liens publics ([#116](https://github.com/RINOHeinrich1/onir-cms/issues/116)) ([1acc823](https://github.com/RINOHeinrich1/onir-cms/commit/1acc823d345840fe24ce85ab91c7258bc39133c9))
* **editor:** Editor V2 collections et régions dynamiques ([#320](https://github.com/RINOHeinrich1/onir-cms/issues/320)) ([7f85fed](https://github.com/RINOHeinrich1/onir-cms/commit/7f85fed6051167066f50fe5b0adc7c61c5b569d9))
* **editor:** insertions typées ([#325](https://github.com/RINOHeinrich1/onir-cms/issues/325)) ([6f996c3](https://github.com/RINOHeinrich1/onir-cms/commit/6f996c3c2c9d836c7b850fbf319ba8ef6f398a30))
* **editor:** LOT A/B identifiants, recherche et édition directe ([#321](https://github.com/RINOHeinrich1/onir-cms/issues/321)) ([c16682a](https://github.com/RINOHeinrich1/onir-cms/commit/c16682ae1f080e4b06cf67245fda69f9349b3343))
* **editor:** sélecteurs de références par libellé ([#323](https://github.com/RINOHeinrich1/onir-cms/issues/323)) ([57e2d10](https://github.com/RINOHeinrich1/onir-cms/commit/57e2d101ccafcfc495f6d053e405ef938ffbcb3b))
* **fiches:** enregistrer une fiche de chatbot comme fiche réutilisable ([#179](https://github.com/RINOHeinrich1/onir-cms/issues/179)) ([52d7f80](https://github.com/RINOHeinrich1/onir-cms/commit/52d7f80aca6387d95ba992588696e9ba50c898cd))
* **fiches:** outils internes de recherche et statuts de qualification ([#203](https://github.com/RINOHeinrich1/onir-cms/issues/203)) ([c3c6895](https://github.com/RINOHeinrich1/onir-cms/commit/c3c6895e87b42b6d10f801a083d01314b8c65e30))
* **fiches:** portée par fiches de collecte et tag input ([#209](https://github.com/RINOHeinrich1/onir-cms/issues/209)) ([67bd9e4](https://github.com/RINOHeinrich1/onir-cms/commit/67bd9e44799af81fccd0ece587d45e2a9dbd7a3b))
* **fiches:** publier automatiquement les fiches des chatbots ([#180](https://github.com/RINOHeinrich1/onir-cms/issues/180)) ([fc58ba9](https://github.com/RINOHeinrich1/onir-cms/commit/fc58ba9b1977a92615b70373a938480fe1ee12e5))
* finaliser les UI chatbot et le dashboard IA ([#248](https://github.com/RINOHeinrich1/onir-cms/issues/248)) ([a3dfad4](https://github.com/RINOHeinrich1/onir-cms/commit/a3dfad4719ea84706143ee58c917d32e724743b2))
* **ia:** extraction structurée multi-fournisseurs ([#92](https://github.com/RINOHeinrich1/onir-cms/issues/92)) ([e340f8d](https://github.com/RINOHeinrich1/onir-cms/commit/e340f8dbe7e76e1131f43f8ba04915f16a2460fa))
* **ia:** profil de raisonnement configurable par fournisseur ([#93](https://github.com/RINOHeinrich1/onir-cms/issues/93)) ([ee7ca32](https://github.com/RINOHeinrich1/onir-cms/commit/ee7ca32b859c52e68534a03ad75ee702418084fe))
* **liens:** aperçus de templates et analyse des chatbots ([#272](https://github.com/RINOHeinrich1/onir-cms/issues/272)) ([69e2733](https://github.com/RINOHeinrich1/onir-cms/commit/69e2733536b06cf6754064a50c81a9280d37f332))
* **liens:** livrer le nouveau studio des paramètres d'affichage ([#295](https://github.com/RINOHeinrich1/onir-cms/issues/295)) ([a77708e](https://github.com/RINOHeinrich1/onir-cms/commit/a77708e2ef8e6c2ee82365c98bac772601f7f4b9))
* **links:** canaux de diffusion multiples (ADR-0041) ([#75](https://github.com/RINOHeinrich1/onir-cms/issues/75)) ([c0b6bee](https://github.com/RINOHeinrich1/onir-cms/commit/c0b6bee46f30872ae87dcefcd90c1c047e1f5be4))
* **links:** count public link visits ([#31](https://github.com/RINOHeinrich1/onir-cms/issues/31)) ([162b5aa](https://github.com/RINOHeinrich1/onir-cms/commit/162b5aa7486734e6a203d32dc8c533b2c9f89ff7))
* **modeles:** bascule entre vue cartes et tableau ([#79](https://github.com/RINOHeinrich1/onir-cms/issues/79)) ([67c2f86](https://github.com/RINOHeinrich1/onir-cms/commit/67c2f86170fab8a3a13e9e5c8e2be72e1643f977))
* **navigation:** boîte à outils responsive à droite du profil ([#89](https://github.com/RINOHeinrich1/onir-cms/issues/89)) ([33984cf](https://github.com/RINOHeinrich1/onir-cms/commit/33984cf718d2d6b0b3d79444fbb180aec92ff17a))
* **notifications:** cloche d'activité du dashboard ([#88](https://github.com/RINOHeinrich1/onir-cms/issues/88)) ([8e52b73](https://github.com/RINOHeinrich1/onir-cms/commit/8e52b73b5e0a8c51657a11ee3a20495c5f862b15))
* **platform:** authentification service-à-service et provisioning ([#274](https://github.com/RINOHeinrich1/onir-cms/issues/274)) ([a6a5b6f](https://github.com/RINOHeinrich1/onir-cms/commit/a6a5b6ff7f214f3d25f8ad6f2d881c4203740ef2))
* **platform:** webhooks sortants et secrets applicatifs ([#53](https://github.com/RINOHeinrich1/onir-cms/issues/53)) ([91599af](https://github.com/RINOHeinrich1/onir-cms/commit/91599afac5ac5ecf06b5c0b2ebc3cf08311479dc))
* **prospects:** groupement par chatbot et ajout manuel ([#270](https://github.com/RINOHeinrich1/onir-cms/issues/270)) ([b4a5bed](https://github.com/RINOHeinrich1/onir-cms/commit/b4a5bed7f0b288758b31df4f9a30ae5e22cee6b9))
* rate limiting IA, cache runtime et sécurité infra ([#255](https://github.com/RINOHeinrich1/onir-cms/issues/255)) ([c83eccd](https://github.com/RINOHeinrich1/onir-cms/commit/c83eccda48d72fe8a249e227597d53d03a1f0c85))
* refonte de la page chatbots et cartes pleine largeur ([#297](https://github.com/RINOHeinrich1/onir-cms/issues/297)) ([7de48bc](https://github.com/RINOHeinrich1/onir-cms/commit/7de48bce433fef5854666cdd20f50828e5fba2ed))
* **scalability:** stockage S3 et temps réel multi-instance ([#253](https://github.com/RINOHeinrich1/onir-cms/issues/253)) ([ea1162e](https://github.com/RINOHeinrich1/onir-cms/commit/ea1162ef1c40244a07b9a43e41032b841838b916))
* **sidebar:** groupes, libellés et champs conditionnels ([#326](https://github.com/RINOHeinrich1/onir-cms/issues/326)) ([ed8ed33](https://github.com/RINOHeinrich1/onir-cms/commit/ed8ed3366bf19ed477a7821d8659cb1ee5f200fc))
* **site:** add legal notices and privacy policy ([#28](https://github.com/RINOHeinrich1/onir-cms/issues/28)) ([ac335fe](https://github.com/RINOHeinrich1/onir-cms/commit/ac335fec32fee5c0c37cd369ac3919e6cee8a3ad))
* **site:** launch the two ONIR CMS demo experiences ([#26](https://github.com/RINOHeinrich1/onir-cms/issues/26)) ([2dd8824](https://github.com/RINOHeinrich1/onir-cms/commit/2dd882431e354c2884cc23040808061acc38c4f2))
* **site:** rediriger la racine applicative vers la connexion ([#37](https://github.com/RINOHeinrich1/onir-cms/issues/37)) ([eb25ef8](https://github.com/RINOHeinrich1/onir-cms/commit/eb25ef87dfca1a6636354e630bc47d60f654f39c))
* **standalone:** assembler les fichiers de build ([#312](https://github.com/RINOHeinrich1/onir-cms/issues/312)) ([75b0442](https://github.com/RINOHeinrich1/onir-cms/commit/75b0442905eecd434ee32001bd17ed3211f676be))
* **standalone:** finaliser le déploiement standalone ([#314](https://github.com/RINOHeinrich1/onir-cms/issues/314)) ([f35aaa6](https://github.com/RINOHeinrich1/onir-cms/commit/f35aaa6d0a6bf9db90e4b7c2b4ef3d09319cdc63))
* **standalone:** socle builds et domaines ([#309](https://github.com/RINOHeinrich1/onir-cms/issues/309)) ([8cdd162](https://github.com/RINOHeinrich1/onir-cms/commit/8cdd1621530a151e5bfe56859b4f890e07f467fa))
* **standalone:** vérification DNS et cycle TLS des domaines ([#313](https://github.com/RINOHeinrich1/onir-cms/issues/313)) ([7f40e06](https://github.com/RINOHeinrich1/onir-cms/commit/7f40e06f93f8039f87154156abe27773ac79fbf5))
* **starter:** aligner le mode lien sur le chat par défaut ([#127](https://github.com/RINOHeinrich1/onir-cms/issues/127)) ([44edb5a](https://github.com/RINOHeinrich1/onir-cms/commit/44edb5ad57a7359347ecec3dfaea3d2d5d96f763))
* **starter:** formulaire de collecte dans le widget ([#131](https://github.com/RINOHeinrich1/onir-cms/issues/131)) ([02aeb1e](https://github.com/RINOHeinrich1/onir-cms/commit/02aeb1ea5462d565b4647d06b867369e5de5c4fc))
* **starter:** personnaliser le fallback heuristique ([#126](https://github.com/RINOHeinrich1/onir-cms/issues/126)) ([3a69fd1](https://github.com/RINOHeinrich1/onir-cms/commit/3a69fd175d0fb5991247ffa0148ebfb29ae418e9))
* **starter:** rendre le markdown dans le mode page ([#133](https://github.com/RINOHeinrich1/onir-cms/issues/133)) ([1470358](https://github.com/RINOHeinrich1/onir-cms/commit/1470358c73a7a99fa2ec385c48cd1ad46c59516a))
* **template:** image importable et logo assistant Starter ([#258](https://github.com/RINOHeinrich1/onir-cms/issues/258)) ([ddb2fa6](https://github.com/RINOHeinrich1/onir-cms/commit/ddb2fa6e6334e51f0a4994094ea213ddad063b09))
* **templates:** assistance IA de création des modèles ([#63](https://github.com/RINOHeinrich1/onir-cms/issues/63)) ([b81f115](https://github.com/RINOHeinrich1/onir-cms/commit/b81f115e7b603060a35915975a2b8b9dbcf6115a))
* **templates:** curseur d'inspection V1 + Natural World 1.1.0 ([#306](https://github.com/RINOHeinrich1/onir-cms/issues/306)) ([d868c5a](https://github.com/RINOHeinrich1/onir-cms/commit/d868c5af71150d657ea32a6bd3c3fbd647ecc226))
* **templates:** exposer le fallback heuristique au SDK ([#124](https://github.com/RINOHeinrich1/onir-cms/issues/124)) ([f8cbea9](https://github.com/RINOHeinrich1/onir-cms/commit/f8cbea999de58d32091306f365d8c414869c7a7e))
* **templates:** libérer les réglages du mode Simple ([#65](https://github.com/RINOHeinrich1/onir-cms/issues/65)) ([f1bc53f](https://github.com/RINOHeinrich1/onir-cms/commit/f1bc53f75a5bda2742331b5aeeadf6058312c2c0))
* **templates:** messages opérateur en temps réel et versions 1.4.1/4.45.2 ([#85](https://github.com/RINOHeinrich1/onir-cms/issues/85)) ([0172059](https://github.com/RINOHeinrich1/onir-cms/commit/017205924257937e112e55f0f0978355c00082fe))
* **templates:** paramétrer les couleurs du widget Starter ([#71](https://github.com/RINOHeinrich1/onir-cms/issues/71)) ([d70aa9e](https://github.com/RINOHeinrich1/onir-cms/commit/d70aa9e6da6b2e3b601919e848ef62236d58b68f))
* **templates:** personnaliser le titre et l'accueil du chatbot ([#73](https://github.com/RINOHeinrich1/onir-cms/issues/73)) ([e9f6b1e](https://github.com/RINOHeinrich1/onir-cms/commit/e9f6b1eec8732148c9497caa9c6db005599773a3))
* **templates:** pièces jointes dans Immersive 4.45.0 ([#47](https://github.com/RINOHeinrich1/onir-cms/issues/47)) ([e2d1e24](https://github.com/RINOHeinrich1/onir-cms/commit/e2d1e2485084f8183b0a302add7b8946569164e1))
* **templates:** rendre le formulaire de collecte fonctionnel ([#130](https://github.com/RINOHeinrich1/onir-cms/issues/130)) ([2c71ff5](https://github.com/RINOHeinrich1/onir-cms/commit/2c71ff5efb7f7173063ed27292afdcd1dc26f4d1))
* **templates:** soigner le widget du template Starter ([#70](https://github.com/RINOHeinrich1/onir-cms/issues/70)) ([bd88e7b](https://github.com/RINOHeinrich1/onir-cms/commit/bd88e7b0812565fd8a2b937efb62c52f6f05a555))
* **templates:** surface widget des liens de chat ([#67](https://github.com/RINOHeinrich1/onir-cms/issues/67)) ([307a82d](https://github.com/RINOHeinrich1/onir-cms/commit/307a82d44c0c5928aa52f811f4305eabe647d389))
* **ui:** actions rapides sur la vue globale ([#99](https://github.com/RINOHeinrich1/onir-cms/issues/99)) ([6be8d43](https://github.com/RINOHeinrich1/onir-cms/commit/6be8d43ac19abd06e8157f4dcebec27c7b58f0dc))
* **ui:** confirmation accessible et finitions mobiles ([#102](https://github.com/RINOHeinrich1/onir-cms/issues/102)) ([58e18a1](https://github.com/RINOHeinrich1/onir-cms/commit/58e18a1cc75db56b63837730bf44cdbec10ae507))
* **ui:** étape Outils dans la modification du chatbot ([#210](https://github.com/RINOHeinrich1/onir-cms/issues/210)) ([1e7408b](https://github.com/RINOHeinrich1/onir-cms/commit/1e7408bc3959b2451a987dd037e317c820db9207))
* **ui:** fée, groupement des leads et accès rapides chatbot ([#268](https://github.com/RINOHeinrich1/onir-cms/issues/268)) ([6f57ef4](https://github.com/RINOHeinrich1/onir-cms/commit/6f57ef4cf7ae73d5f0fa1f28318bf45606c8a6b5))
* **ui:** filtre origine multi-valeurs ([#104](https://github.com/RINOHeinrich1/onir-cms/issues/104)) ([63e6e0b](https://github.com/RINOHeinrich1/onir-cms/commit/63e6e0bd6f066d92589a41846351a1a5a4584458))
* **ui:** fusionner Configuration et Paramètres IA ([#201](https://github.com/RINOHeinrich1/onir-cms/issues/201)) ([ec55d74](https://github.com/RINOHeinrich1/onir-cms/commit/ec55d74bdbb6d60849301c261d4acf4f50e36b20))
* **ui:** IA et configuration dans le menu compte ([#200](https://github.com/RINOHeinrich1/onir-cms/issues/200)) ([f9dad60](https://github.com/RINOHeinrich1/onir-cms/commit/f9dad6045130ffd0ea873ca0a71d0adb90b2518d))
* **ui:** identité ONIR CMS et refonte des listes ([#97](https://github.com/RINOHeinrich1/onir-cms/issues/97)) ([704baca](https://github.com/RINOHeinrich1/onir-cms/commit/704baca6be1df93816118149d794141341fbe704))
* **ui:** Leads, fichiers et retours utilisateur ([#41](https://github.com/RINOHeinrich1/onir-cms/issues/41)) ([b5c3854](https://github.com/RINOHeinrich1/onir-cms/commit/b5c3854edbd6e8e5308b8bda0bcbb761bb6d954f))
* **ui:** liens membres et modale organisation ([#199](https://github.com/RINOHeinrich1/onir-cms/issues/199)) ([f62bed4](https://github.com/RINOHeinrich1/onir-cms/commit/f62bed4cfc051086978b0c88538f0c8d0766ce2c))
* **ui:** modale profils et action membre ([#197](https://github.com/RINOHeinrich1/onir-cms/issues/197)) ([1f114b0](https://github.com/RINOHeinrich1/onir-cms/commit/1f114b029ce4b123ec33409b8d49cf2faa05c0df))
* **ui:** notifications lues + aperçu standalone ([#171](https://github.com/RINOHeinrich1/onir-cms/issues/171)) ([4ca4270](https://github.com/RINOHeinrich1/onir-cms/commit/4ca427059dc500193a364457c67e790718b18f60))
* **ui:** organisations, membres et profils de limites ([#196](https://github.com/RINOHeinrich1/onir-cms/issues/196)) ([85dfabd](https://github.com/RINOHeinrich1/onir-cms/commit/85dfabd8a4bfd17dc109b3ae04b2f81ad5ad746e))
* **ui:** organiser les paramètres IA en onglets ([#100](https://github.com/RINOHeinrich1/onir-cms/issues/100)) ([1021212](https://github.com/RINOHeinrich1/onir-cms/commit/1021212a81d24923b9adcdde343e99969d97fe70))
* **ui:** pagination et filtre chatbot multi-valeurs ([#103](https://github.com/RINOHeinrich1/onir-cms/issues/103)) ([1765d57](https://github.com/RINOHeinrich1/onir-cms/commit/1765d570be55cb80da515639dfd7fa79cda32d89))
* **ui:** paramètres du compte unifiés ([#198](https://github.com/RINOHeinrich1/onir-cms/issues/198)) ([8c081f2](https://github.com/RINOHeinrich1/onir-cms/commit/8c081f271412ea4ea044b66495c4da8b53bddbe6))
* **ui:** recherche et cartes mobiles sur les listes restantes ([#101](https://github.com/RINOHeinrich1/onir-cms/issues/101)) ([fc45d4d](https://github.com/RINOHeinrich1/onir-cms/commit/fc45d4d74b25b0e0fc6b1ddd586f9f94e564c6d1))
* **ui:** renommer les chatbots en assistants IA ([#315](https://github.com/RINOHeinrich1/onir-cms/issues/315)) ([7080eef](https://github.com/RINOHeinrich1/onir-cms/commit/7080eefde4581e5d570b84bae4d3bf09172bc6ed))
* **ui:** replier les objets et collections de paramètres ([#318](https://github.com/RINOHeinrich1/onir-cms/issues/318)) ([e903e25](https://github.com/RINOHeinrich1/onir-cms/commit/e903e25026aca8dd445733c4d670828a7ba8fc33))
* **ui:** trois onglets de configuration ([#202](https://github.com/RINOHeinrich1/onir-cms/issues/202)) ([8a21215](https://github.com/RINOHeinrich1/onir-cms/commit/8a21215dd005bf689c4d90c84a12aba9720d57f9))
* **web:** add public landing and plugin marketplace ([#22](https://github.com/RINOHeinrich1/onir-cms/issues/22)) ([f724013](https://github.com/RINOHeinrich1/onir-cms/commit/f724013fcaff67a33a3fff33f0fdcddb0286259e))
* **webhooks:** livrer les webhooks événementiels en bêta ([#293](https://github.com/RINOHeinrich1/onir-cms/issues/293)) ([cd1d24e](https://github.com/RINOHeinrich1/onir-cms/commit/cd1d24ea674c8bbb5252655bfc93f0f1f1b6f8c0))
* **webhooks:** webhooks sur fiches de collecte (ADR-0061) ([#159](https://github.com/RINOHeinrich1/onir-cms/issues/159)) ([ed15eb9](https://github.com/RINOHeinrich1/onir-cms/commit/ed15eb9a95ef203fc3fa1d0d435511a55850420c))


### Bug Fixes

* **ai:** accès runtime des clusters opaques ([#193](https://github.com/RINOHeinrich1/onir-cms/issues/193)) ([6e11de9](https://github.com/RINOHeinrich1/onir-cms/commit/6e11de9a06d23015e816f3e2a3a107a9b702ea55))
* **ai:** clusters opaques et modèles explicitement partagés ([#192](https://github.com/RINOHeinrich1/onir-cms/issues/192)) ([1f567db](https://github.com/RINOHeinrich1/onir-cms/commit/1f567dbc85424a8cec21406294e9367abb0b70bb))
* **ai:** défauts de provisioning et plafond global ([#191](https://github.com/RINOHeinrich1/onir-cms/issues/191)) ([8acd628](https://github.com/RINOHeinrich1/onir-cms/commit/8acd628d9fac0781ee7e1bc40419c66bc1b12fca))
* **ai:** profil de limites comme seule source de vérité ([#195](https://github.com/RINOHeinrich1/onir-cms/issues/195)) ([7e7f2d4](https://github.com/RINOHeinrich1/onir-cms/commit/7e7f2d4931d7c7c9abb8aca2ef3b19cfbc18f04d))
* **ai:** utiliser le défaut Assistant interne pour la création ([#136](https://github.com/RINOHeinrich1/onir-cms/issues/136)) ([6e8cb7c](https://github.com/RINOHeinrich1/onir-cms/commit/6e8cb7c4bfc8a1d94c8d49f81c653dd6adb4f978))
* **build:** auto-héberger Montserrat pour un build Turbopack fiable ([#86](https://github.com/RINOHeinrich1/onir-cms/issues/86)) ([62ec082](https://github.com/RINOHeinrich1/onir-cms/commit/62ec08251e6992dce69b92b5de58e5b5a74e820f))
* **build:** retry du téléchargement PostgreSQL ([#231](https://github.com/RINOHeinrich1/onir-cms/issues/231)) ([4eb714d](https://github.com/RINOHeinrich1/onir-cms/commit/4eb714d7df854490e6d38260e37fe13dccb55d6b))
* **chat:** activer explicitement l'outil de recherche par chatbot ([#205](https://github.com/RINOHeinrich1/onir-cms/issues/205)) ([a3edefd](https://github.com/RINOHeinrich1/onir-cms/commit/a3edefdf64df67bc57936a6faed4e4c09916652a))
* **chatbot-ai:** retenter avec plus de tokens et JSON structuré ([#178](https://github.com/RINOHeinrich1/onir-cms/issues/178)) ([cb152cb](https://github.com/RINOHeinrich1/onir-cms/commit/cb152cb855696bf69cce32fac82ed021b5afb58c))
* **chatbot:** afficher les connaissances en attente dans les données ([#147](https://github.com/RINOHeinrich1/onir-cms/issues/147)) ([9b4fa2a](https://github.com/RINOHeinrich1/onir-cms/commit/9b4fa2afabe4c6fafc1fd2244e3a83d3701727f5))
* **chatbot:** autoriser les chatbots de présentation sans fiche ([#122](https://github.com/RINOHeinrich1/onir-cms/issues/122)) ([10b7557](https://github.com/RINOHeinrich1/onir-cms/commit/10b75578d993916a9a6de57b3296354dbfb6e7a1))
* **chatbot:** conserver les connaissances du brouillon IA ([#144](https://github.com/RINOHeinrich1/onir-cms/issues/144)) ([5836220](https://github.com/RINOHeinrich1/onir-cms/commit/58362201211bc0f94b7be0a9fd62f28daf75580f))
* **chatbot:** convertir les select sans options en texte ([#139](https://github.com/RINOHeinrich1/onir-cms/issues/139)) ([42240ca](https://github.com/RINOHeinrich1/onir-cms/commit/42240ca82d8d722314a48bd9a78f325a5ad3df9c))
* **chatbot:** élargir la recherche de fiches sans résultat littéral ([#213](https://github.com/RINOHeinrich1/onir-cms/issues/213)) ([4822729](https://github.com/RINOHeinrich1/onir-cms/commit/4822729260a30d68baef31259ab6caba13f6427e))
* **chatbot:** intégrer les connaissances du site et des documents ([#142](https://github.com/RINOHeinrich1/onir-cms/issues/142)) ([5ad1f14](https://github.com/RINOHeinrich1/onir-cms/commit/5ad1f144e24129d0cddb749678c6c5a557c9ccad))
* **chatbot:** journaliser la question heuristique comme message utilisateur ([#123](https://github.com/RINOHeinrich1/onir-cms/issues/123)) ([a6ea5f1](https://github.com/RINOHeinrich1/onir-cms/commit/a6ea5f197804134be385d0db85b0249c08631a28))
* **chatbot:** persister la mission dans les brouillons ([#212](https://github.com/RINOHeinrich1/onir-cms/issues/212)) ([41301f1](https://github.com/RINOHeinrich1/onir-cms/commit/41301f1fd36c339179572a3d877f63b98ca80248))
* **chatbot:** remonter les erreurs du wizard en toast ([#137](https://github.com/RINOHeinrich1/onir-cms/issues/137)) ([21aed92](https://github.com/RINOHeinrich1/onir-cms/commit/21aed9278fa22fafa40a7608a1c2b66ab8fa969f))
* **chatbots:** carte IA de la page plein écran ([#230](https://github.com/RINOHeinrich1/onir-cms/issues/230)) ([30374db](https://github.com/RINOHeinrich1/onir-cms/commit/30374db96431a944bbc9afa5ae74fe93cb6ca3ec))
* **chatbots:** carte modèles IA ([#235](https://github.com/RINOHeinrich1/onir-cms/issues/235)) ([fbc6df0](https://github.com/RINOHeinrich1/onir-cms/commit/fbc6df0067b9c35afdef8fdaa4de9c52fb27ee53))
* **chatbots:** configuration en plein écran ([#227](https://github.com/RINOHeinrich1/onir-cms/issues/227)) ([f2458ba](https://github.com/RINOHeinrich1/onir-cms/commit/f2458ba61554c772ad57ff4413c93a86a2409f55))
* **chatbots:** détails sidebar et onglets ([#236](https://github.com/RINOHeinrich1/onir-cms/issues/236)) ([624bef3](https://github.com/RINOHeinrich1/onir-cms/commit/624bef3052dcee80a1744c250788cb735d31e397))
* **chatbots:** espacement des choix d'opération ([#239](https://github.com/RINOHeinrich1/onir-cms/issues/239)) ([cc26ba0](https://github.com/RINOHeinrich1/onir-cms/commit/cc26ba0b31d615713a5a287977a7849b2a8915f2))
* **chatbots:** finitions de la page plein écran ([#229](https://github.com/RINOHeinrich1/onir-cms/issues/229)) ([7e89e07](https://github.com/RINOHeinrich1/onir-cms/commit/7e89e07e48cdd469677a795eb6079e93a48a2ee1))
* **chatbots:** fond de la zone de travail ([#244](https://github.com/RINOHeinrich1/onir-cms/issues/244)) ([9078b14](https://github.com/RINOHeinrich1/onir-cms/commit/9078b14f3752ad545a3f01da6d3104cdf25010bf))
* **chatbots:** grille plein écran du wizard ([#228](https://github.com/RINOHeinrich1/onir-cms/issues/228)) ([2688883](https://github.com/RINOHeinrich1/onir-cms/commit/268888346359e849f44610ade302d83d074ce247))
* **chatbots:** header et fonds de la maquette ([#237](https://github.com/RINOHeinrich1/onir-cms/issues/237)) ([9dfaba6](https://github.com/RINOHeinrich1/onir-cms/commit/9dfaba693831c2f8c34be5379c4523fa3f4144ed))
* **chatbots:** Informer par défaut ([#246](https://github.com/RINOHeinrich1/onir-cms/issues/246)) ([d185324](https://github.com/RINOHeinrich1/onir-cms/commit/d1853248a27b88e365009984521d8852d022a07a))
* **chatbots:** onglets et choix de contenus ([#234](https://github.com/RINOHeinrich1/onir-cms/issues/234)) ([7c2f676](https://github.com/RINOHeinrich1/onir-cms/commit/7c2f6764c9594e66804f2d6dd2a40e7ac7f04cdc))
* **chatbots:** placer la création en tête de liste ([#298](https://github.com/RINOHeinrich1/onir-cms/issues/298)) ([a76f8bc](https://github.com/RINOHeinrich1/onir-cms/commit/a76f8bc4f17243ca1b98a1ae0d7a058b76925f7e))
* **chatbots:** propager le cluster IA partagé à la génération ([#220](https://github.com/RINOHeinrich1/onir-cms/issues/220)) ([df1589c](https://github.com/RINOHeinrich1/onir-cms/commit/df1589c9e3bf34c80c26d4ecf3cb77c1e96c700f))
* **chatbots:** rétablir l'onglet Fiches ([#233](https://github.com/RINOHeinrich1/onir-cms/issues/233)) ([833f9c3](https://github.com/RINOHeinrich1/onir-cms/commit/833f9c3b1e89788a4d2aa335e3150363d101019e))
* **chatbots:** sidebar blanche ([#238](https://github.com/RINOHeinrich1/onir-cms/issues/238)) ([63bffa3](https://github.com/RINOHeinrich1/onir-cms/commit/63bffa3664fe0093bb47940dbe25dcac2df378c6))
* **chatbots:** utiliser l'IA partagée pour la création assistée ([#219](https://github.com/RINOHeinrich1/onir-cms/issues/219)) ([3b1e722](https://github.com/RINOHeinrich1/onir-cms/commit/3b1e722ade61ca1b337213ccdf250aad1ae4ef95))
* **chatbot:** synchroniser le template widget depuis la page ([#138](https://github.com/RINOHeinrich1/onir-cms/issues/138)) ([0ef9dd5](https://github.com/RINOHeinrich1/onir-cms/commit/0ef9dd50f9075fe9a9072f52afa71d2fed26d485))
* **chatbot:** transmettre les connaissances en attente aux données ([#149](https://github.com/RINOHeinrich1/onir-cms/issues/149)) ([53c25a3](https://github.com/RINOHeinrich1/onir-cms/commit/53c25a39af9a2687f2ccd55e85c3732adaed3741))
* **chat:** fiabiliser la collecte des fiches de collecte ([#161](https://github.com/RINOHeinrich1/onir-cms/issues/161)) ([8e63266](https://github.com/RINOHeinrich1/onir-cms/commit/8e63266061480982d1eb6ac409faa1ea980ab197))
* **ci:** start the Next server for E2E ([#10](https://github.com/RINOHeinrich1/onir-cms/issues/10)) ([6d1b0f5](https://github.com/RINOHeinrich1/onir-cms/commit/6d1b0f5da2a86aa02eba171ba46b32b04adb43a9))
* **connaissances:** actions du détail accessibles ([#155](https://github.com/RINOHeinrich1/onir-cms/issues/155)) ([394989b](https://github.com/RINOHeinrich1/onir-cms/commit/394989b30adbc92ad560f387e0d9767a9883dd2c))
* **connaissances:** contenir le détail sur mobile ([#152](https://github.com/RINOHeinrich1/onir-cms/issues/152)) ([0e0b2da](https://github.com/RINOHeinrich1/onir-cms/commit/0e0b2da0e834f32b977b0c51e5443e2fc39a8d2e))
* **connaissances:** métadonnées du détail sur mobile ([#153](https://github.com/RINOHeinrich1/onir-cms/issues/153)) ([70f3abd](https://github.com/RINOHeinrich1/onir-cms/commit/70f3abd318c65fac2986e967de9d9ecbf57a5c4d))
* **connaissances:** prioriser les métadonnées du détail ([#154](https://github.com/RINOHeinrich1/onir-cms/issues/154)) ([7766430](https://github.com/RINOHeinrich1/onir-cms/commit/7766430ccc19420dc48fdc1d41a29abdfe3e9b30))
* conserver les paramètres compatibles au changement de template ([#266](https://github.com/RINOHeinrich1/onir-cms/issues/266)) ([fecb352](https://github.com/RINOHeinrich1/onir-cms/commit/fecb35289047c5aef9fb8b9d030ef87074acf314))
* **conversations:** ajuster l'inbox mobile ([#106](https://github.com/RINOHeinrich1/onir-cms/issues/106)) ([497afa5](https://github.com/RINOHeinrich1/onir-cms/commit/497afa5f69338855c6ba7a06fc59e9490b90afa2))
* **conversations:** liste mobile sans fil vide ([#107](https://github.com/RINOHeinrich1/onir-cms/issues/107)) ([61550c4](https://github.com/RINOHeinrich1/onir-cms/commit/61550c4dcac6fc5000f26202cb218bffca1f83d8))
* **conversations:** scroll de la liste dans la sidebar ([#108](https://github.com/RINOHeinrich1/onir-cms/issues/108)) ([46105d9](https://github.com/RINOHeinrich1/onir-cms/commit/46105d9682ff7117ac4d7e954eeadb7b4a20a995))
* **conversations:** unifier les menus et déplacer le résumé dans le panneau ([#110](https://github.com/RINOHeinrich1/onir-cms/issues/110)) ([e58c24c](https://github.com/RINOHeinrich1/onir-cms/commit/e58c24cdf8d7393809057491258ad7a90dc716fb))
* **conversations:** vue chatbots plein écran sur desktop ([#216](https://github.com/RINOHeinrich1/onir-cms/issues/216)) ([77a6196](https://github.com/RINOHeinrich1/onir-cms/commit/77a6196677066a800033c80deb8796137247d24b))
* **dashboard:** raccourcir les libellés des cartes d'erreur ([#174](https://github.com/RINOHeinrich1/onir-cms/issues/174)) ([fcc9556](https://github.com/RINOHeinrich1/onir-cms/commit/fcc9556708944bd2a658d91bba45a2fcfeac7eee))
* **display:** garder la toolbar d’aperçu complète et fixe sur mobile ([63be7c2](https://github.com/RINOHeinrich1/onir-cms/commit/63be7c2ab0705c870710d8bc8ed99b5039c29d84))
* **display:** garder les outils d’édition visibles sur mobile ([cff4b9b](https://github.com/RINOHeinrich1/onir-cms/commit/cff4b9b0e1f34c5c47b2fff7df80e643eb0d276f))
* **editor:** conserver le champ brut sans cible de référence ([#324](https://github.com/RINOHeinrich1/onir-cms/issues/324)) ([0452690](https://github.com/RINOHeinrich1/onir-cms/commit/0452690460eb16ff41dd4d7a9eb3980681602da1))
* **editor:** repli en inspection et curseur ([#327](https://github.com/RINOHeinrich1/onir-cms/issues/327)) ([6f10ea1](https://github.com/RINOHeinrich1/onir-cms/commit/6f10ea1fa065e6a39b17f5ba657a3ea83a5222c0))
* **fiche:** extraire le JSON de la réponse IA ([#69](https://github.com/RINOHeinrich1/onir-cms/issues/69)) ([0172bac](https://github.com/RINOHeinrich1/onir-cms/commit/0172bacb18f3f4a4babef2ea79e09296e1c88aa2))
* **ia:** remonter l'usage tokens sur le fournisseur configuré ([#95](https://github.com/RINOHeinrich1/onir-cms/issues/95)) ([fbc3b11](https://github.com/RINOHeinrich1/onir-cms/commit/fbc3b11577ee371a0fa5c881e6563433c197c5ac))
* **leads:** créer une fiche depuis une fiche de collecte ([#217](https://github.com/RINOHeinrich1/onir-cms/issues/217)) ([41d2124](https://github.com/RINOHeinrich1/onir-cms/commit/41d2124059751b276f62e9f0abc3589c61406969))
* **leads:** libeller les fiches sans prospect Ajout Manuel ([#218](https://github.com/RINOHeinrich1/onir-cms/issues/218)) ([48d02af](https://github.com/RINOHeinrich1/onir-cms/commit/48d02af2cc0a6ed2394063be5c01a84b4f0b2a99))
* **liens:** supprimer un chatbot avec ses conversations ([#176](https://github.com/RINOHeinrich1/onir-cms/issues/176)) ([620b574](https://github.com/RINOHeinrich1/onir-cms/commit/620b574c488a3155a0206f3b27050ee2946443e0))
* **links:** autoriser la suspension des deux canaux ([#76](https://github.com/RINOHeinrich1/onir-cms/issues/76)) ([48b1db0](https://github.com/RINOHeinrich1/onir-cms/commit/48b1db01d7625029814fb2768e33f052768dc97d))
* **notifications:** inclure les alertes dans « Tout marquer comme lu » ([#172](https://github.com/RINOHeinrich1/onir-cms/issues/172)) ([1b44415](https://github.com/RINOHeinrich1/onir-cms/commit/1b444152735cbe20890c97bc8086f93f1bf6459c))
* **pdf:** interpréter le Markdown inline des fiches ([#221](https://github.com/RINOHeinrich1/onir-cms/issues/221)) ([d755ebe](https://github.com/RINOHeinrich1/onir-cms/commit/d755ebea7de8bc734b7eefd372400fe091c8c9db))
* **preprod:** séparer le smoke applicatif de la landing ([#58](https://github.com/RINOHeinrich1/onir-cms/issues/58)) ([53e625e](https://github.com/RINOHeinrich1/onir-cms/commit/53e625eb8c0051f36bfc04b0e79155622589cff3))
* publication récursive des sous-fiches ([#264](https://github.com/RINOHeinrich1/onir-cms/issues/264)) ([4ef300b](https://github.com/RINOHeinrich1/onir-cms/commit/4ef300bf41e24806478b981103c7760d29081e53))
* **security:** ship Next.js 16.4.2 security updates ([#16](https://github.com/RINOHeinrich1/onir-cms/issues/16)) ([a3a408f](https://github.com/RINOHeinrich1/onir-cms/commit/a3a408f6169b9ce4f4ebfae21316034d025b7572))
* **sidebar:** appliquer visibleWhen aux éléments de collection ([#328](https://github.com/RINOHeinrich1/onir-cms/issues/328)) ([c068790](https://github.com/RINOHeinrich1/onir-cms/commit/c068790f82d95aac77080845761dcc9c66513092))
* **starter:** déclarer modelForm pour la fiche de collecte ([#128](https://github.com/RINOHeinrich1/onir-cms/issues/128)) ([7158887](https://github.com/RINOHeinrich1/onir-cms/commit/7158887a7a29e1918d76b4694fa567da3083e9a5))
* **starter:** rendre le fil de discussion page scrollable ([#132](https://github.com/RINOHeinrich1/onir-cms/issues/132)) ([78c005c](https://github.com/RINOHeinrich1/onir-cms/commit/78c005cf84cbe6a85b1b2031cb2484c3f2f4b116))
* **templates:** attendre l'upload Immersive (4.45.1) ([#49](https://github.com/RINOHeinrich1/onir-cms/issues/49)) ([2a56b18](https://github.com/RINOHeinrich1/onir-cms/commit/2a56b1820206c17a86914de239fc022d9dadb7b5))
* **templates:** conserver les clés techniques existantes ([#45](https://github.com/RINOHeinrich1/onir-cms/issues/45)) ([403edc2](https://github.com/RINOHeinrich1/onir-cms/commit/403edc235aa1faacdfc83b3afc9fa61a1fa1e478))
* **templates:** empêcher le rechargement du formulaire IA ([#64](https://github.com/RINOHeinrich1/onir-cms/issues/64)) ([8aa2b00](https://github.com/RINOHeinrich1/onir-cms/commit/8aa2b00bf001d63cd8eda9446961a3d9078a9dce))
* **templates:** lire modelForm depuis la configuration chatbot ([#129](https://github.com/RINOHeinrich1/onir-cms/issues/129)) ([0afae40](https://github.com/RINOHeinrich1/onir-cms/commit/0afae40f19a29771cd40c2dbc7345d60cf9e3c30))
* **templates:** ouvrir le mode Simple quand les réglages existent ([#66](https://github.com/RINOHeinrich1/onir-cms/issues/66)) ([1ef10cb](https://github.com/RINOHeinrich1/onir-cms/commit/1ef10cb6b143d348e5a726db4de2bb81b4d17b91))
* **templates:** saisir ou coller une couleur hexadécimale ([#72](https://github.com/RINOHeinrich1/onir-cms/issues/72)) ([b72309f](https://github.com/RINOHeinrich1/onir-cms/commit/b72309fc3295b89674fdeca1ba0a336fc239d6db))
* **template:** utiliser l’URL publique des assets image ([#260](https://github.com/RINOHeinrich1/onir-cms/issues/260)) ([e58babb](https://github.com/RINOHeinrich1/onir-cms/commit/e58babbbd061600969b57ef5bab46435f4c40006))
* **ui:** afficher les menus d'actions au-dessus des cartes ([#112](https://github.com/RINOHeinrich1/onir-cms/issues/112)) ([7ae9ef6](https://github.com/RINOHeinrich1/onir-cms/commit/7ae9ef69537431301db981a106c9d4cfa06e45e4))
* **ui:** cartes mobiles pour prospects et fournisseurs IA ([#98](https://github.com/RINOHeinrich1/onir-cms/issues/98)) ([fdbd8b2](https://github.com/RINOHeinrich1/onir-cms/commit/fdbd8b27bb726a43f1512738f003ec9218340884))
* **ui:** dimensionner les cases des listes de fiches ([#208](https://github.com/RINOHeinrich1/onir-cms/issues/208)) ([eaa6723](https://github.com/RINOHeinrich1/onir-cms/commit/eaa6723fb1157979a5573b79ef7ab04c6e4144b4))
* **ui:** rendre le toggle de recherche cliquable ([#207](https://github.com/RINOHeinrich1/onir-cms/issues/207)) ([1c8d4e7](https://github.com/RINOHeinrich1/onir-cms/commit/1c8d4e7167950a3990e18b5edbbd710bf184cead))
* **ui:** succès en toasts ([#43](https://github.com/RINOHeinrich1/onir-cms/issues/43)) ([bb604a1](https://github.com/RINOHeinrich1/onir-cms/commit/bb604a192c09f935151a75fa9f658aa26e7c80f9))
* **ui:** toggle compact pour l'outil de recherche ([#206](https://github.com/RINOHeinrich1/onir-cms/issues/206)) ([6baff78](https://github.com/RINOHeinrich1/onir-cms/commit/6baff783815045a61bcd8dd5e147bd32bd23033e))
* **webhooks:** gérer le lookup DNS all:true (Node 22) ([#160](https://github.com/RINOHeinrich1/onir-cms/issues/160)) ([1bc7087](https://github.com/RINOHeinrich1/onir-cms/commit/1bc7087021e58a8928af5198a306181ecfea5cbf))
* **webhooks:** lire la clé de chiffrement depuis la configuration ([#55](https://github.com/RINOHeinrich1/onir-cms/issues/55)) ([fc7ff42](https://github.com/RINOHeinrich1/onir-cms/commit/fc7ff42af8c6efcab280de0ee3421d77e2fba0d7))
* **widget:** supprimer le doublon du premier message ([#186](https://github.com/RINOHeinrich1/onir-cms/issues/186)) ([253f654](https://github.com/RINOHeinrich1/onir-cms/commit/253f65462bfd7d84363ed61efe9f1c5f26c77d1d))
* **widget:** un aperçu fidèle sur un site hôte ([#177](https://github.com/RINOHeinrich1/onir-cms/issues/177)) ([bf262fb](https://github.com/RINOHeinrich1/onir-cms/commit/bf262fbef87050677f607d2c59d22a1535f27a4d))

## [0.43.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.43.0...v0.43.1) (2026-11-25)


### Bug Fixes

* **display:** garder les outils d’édition visibles sur mobile ([cff4b9b](https://github.com/RINOHeinrich1/onir-cms/commit/cff4b9b0e1f34c5c47b2fff7df80e643eb0d276f))

## [0.43.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.42.0...v0.43.0) (2026-11-25)


### Features

* **editor:** insertions typées ([#325](https://github.com/RINOHeinrich1/onir-cms/issues/325)) ([6f996c3](https://github.com/RINOHeinrich1/onir-cms/commit/6f996c3c2c9d836c7b850fbf319ba8ef6f398a30))
* **editor:** LOT A/B identifiants, recherche et édition directe ([#321](https://github.com/RINOHeinrich1/onir-cms/issues/321)) ([c16682a](https://github.com/RINOHeinrich1/onir-cms/commit/c16682ae1f080e4b06cf67245fda69f9349b3343))
* **editor:** sélecteurs de références par libellé ([#323](https://github.com/RINOHeinrich1/onir-cms/issues/323)) ([57e2d10](https://github.com/RINOHeinrich1/onir-cms/commit/57e2d101ccafcfc495f6d053e405ef938ffbcb3b))
* **sidebar:** groupes, libellés et champs conditionnels ([#326](https://github.com/RINOHeinrich1/onir-cms/issues/326)) ([ed8ed33](https://github.com/RINOHeinrich1/onir-cms/commit/ed8ed3366bf19ed477a7821d8659cb1ee5f200fc))


### Bug Fixes

* **editor:** conserver le champ brut sans cible de référence ([#324](https://github.com/RINOHeinrich1/onir-cms/issues/324)) ([0452690](https://github.com/RINOHeinrich1/onir-cms/commit/0452690460eb16ff41dd4d7a9eb3980681602da1))
* **editor:** repli en inspection et curseur ([#327](https://github.com/RINOHeinrich1/onir-cms/issues/327)) ([6f10ea1](https://github.com/RINOHeinrich1/onir-cms/commit/6f10ea1fa065e6a39b17f5ba657a3ea83a5222c0))
* **sidebar:** appliquer visibleWhen aux éléments de collection ([#328](https://github.com/RINOHeinrich1/onir-cms/issues/328)) ([c068790](https://github.com/RINOHeinrich1/onir-cms/commit/c068790f82d95aac77080845761dcc9c66513092))

## [0.42.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.41.0...v0.42.0) (2026-11-24)


### Features

* **editor:** Editor V2 collections et régions dynamiques ([#320](https://github.com/RINOHeinrich1/onir-cms/issues/320)) ([7f85fed](https://github.com/RINOHeinrich1/onir-cms/commit/7f85fed6051167066f50fe5b0adc7c61c5b569d9))
* **ui:** replier les objets et collections de paramètres ([#318](https://github.com/RINOHeinrich1/onir-cms/issues/318)) ([e903e25](https://github.com/RINOHeinrich1/onir-cms/commit/e903e25026aca8dd445733c4d670828a7ba8fc33))

## [0.41.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.40.0...v0.41.0) (2026-11-24)


### Features

* **ui:** renommer les chatbots en assistants IA ([#315](https://github.com/RINOHeinrich1/onir-cms/issues/315)) ([7080eef](https://github.com/RINOHeinrich1/onir-cms/commit/7080eefde4581e5d570b84bae4d3bf09172bc6ed))

## [0.40.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.39.0...v0.40.0) (2026-11-24)


### Features

* **standalone:** assembler les fichiers de build ([#312](https://github.com/RINOHeinrich1/onir-cms/issues/312)) ([75b0442](https://github.com/RINOHeinrich1/onir-cms/commit/75b0442905eecd434ee32001bd17ed3211f676be))
* **standalone:** finaliser le déploiement standalone ([#314](https://github.com/RINOHeinrich1/onir-cms/issues/314)) ([f35aaa6](https://github.com/RINOHeinrich1/onir-cms/commit/f35aaa6d0a6bf9db90e4b7c2b4ef3d09319cdc63))
* **standalone:** socle builds et domaines ([#309](https://github.com/RINOHeinrich1/onir-cms/issues/309)) ([8cdd162](https://github.com/RINOHeinrich1/onir-cms/commit/8cdd1621530a151e5bfe56859b4f890e07f467fa))
* **standalone:** vérification DNS et cycle TLS des domaines ([#313](https://github.com/RINOHeinrich1/onir-cms/issues/313)) ([7f40e06](https://github.com/RINOHeinrich1/onir-cms/commit/7f40e06f93f8039f87154156abe27773ac79fbf5))

## [0.39.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.1...v0.39.0) (2026-11-23)


### Features

* **ai:** finaliser les usages IA, clusters et parcours chatbot ([#114](https://github.com/RINOHeinrich1/onir-cms/issues/114)) ([9baadbb](https://github.com/RINOHeinrich1/onir-cms/commit/9baadbb1db3f1ae6a18a2da531bee97c33e4f9f4))
* **ai:** profils de limites vivants ([#194](https://github.com/RINOHeinrich1/onir-cms/issues/194)) ([89bca86](https://github.com/RINOHeinrich1/onir-cms/commit/89bca8630f14ea6406b593a6f0f849608e105f62))
* **ai:** quotas, partage et offres plateforme ([#189](https://github.com/RINOHeinrich1/onir-cms/issues/189)) ([5db2ca7](https://github.com/RINOHeinrich1/onir-cms/commit/5db2ca780142338ee6d2ef299466b8cc8e95ea6b))
* API plateforme et quotas messages/stockage ([c04faa9](https://github.com/RINOHeinrich1/onir-cms/commit/c04faa9f73086f7867e3d85adad9ef9eddc2bdb3))
* **api-v1:** conversation et messages chatbot ([#187](https://github.com/RINOHeinrich1/onir-cms/issues/187)) ([55dee0b](https://github.com/RINOHeinrich1/onir-cms/commit/55dee0b2a350d6c0ae71e09239abce73e32150d7))
* **api:** API publique v1 et Swagger authentifié ([#82](https://github.com/RINOHeinrich1/onir-cms/issues/82)) ([8000ece](https://github.com/RINOHeinrich1/onir-cms/commit/8000ecea27c97d1432027933d6bb8f6afdc61413))
* **api:** clés API et recherche de fiches ([#51](https://github.com/RINOHeinrich1/onir-cms/issues/51)) ([7f36a9e](https://github.com/RINOHeinrich1/onir-cms/commit/7f36a9e0b8f4eb323e3355b61d570fa1489949fc))
* **assistant:** import de connaissances et sélection média ([#251](https://github.com/RINOHeinrich1/onir-cms/issues/251)) ([f9c9c2e](https://github.com/RINOHeinrich1/onir-cms/commit/f9c9c2ef1db1d6846577088c868868f4224bbc1a))
* **assistant:** livrer le builder IA et les améliorations de création ([#249](https://github.com/RINOHeinrich1/onir-cms/issues/249)) ([7fbca7c](https://github.com/RINOHeinrich1/onir-cms/commit/7fbca7c08c0ec0b256d771aa93e69f7ef4b39217))
* **brand:** replace header logo with ONIR CMS ([#20](https://github.com/RINOHeinrich1/onir-cms/issues/20)) ([631ee55](https://github.com/RINOHeinrich1/onir-cms/commit/631ee55e5a2ca1f2f4c412ab073c9133fbe30666))
* **chat:** add anonymous visitor identification mode ([#34](https://github.com/RINOHeinrich1/onir-cms/issues/34)) ([44a718b](https://github.com/RINOHeinrich1/onir-cms/commit/44a718b6009c7405a5b7ab0997f60e9f8899a080))
* chatbot config-only, résumés, audits et préparation production ([#109](https://github.com/RINOHeinrich1/onir-cms/issues/109)) ([bf5f68a](https://github.com/RINOHeinrich1/onir-cms/commit/bf5f68ab94bc821165dc198c67fd6beeb68aed46))
* **chatbot-ai:** préremplir les paramètres statiques du template ([#181](https://github.com/RINOHeinrich1/onir-cms/issues/181)) ([58dcb6e](https://github.com/RINOHeinrich1/onir-cms/commit/58dcb6e849e01b4c484cbcbd11213a3e26956f59))
* **chatbot:** actualiser les données existantes ([#143](https://github.com/RINOHeinrich1/onir-cms/issues/143)) ([c58cd4d](https://github.com/RINOHeinrich1/onir-cms/commit/c58cd4da0a2f1a19b8d7d6dcbc77a4370d15fda9))
* **chatbot:** afficher Terminer dès que la configuration est valide ([#141](https://github.com/RINOHeinrich1/onir-cms/issues/141)) ([d6fd921](https://github.com/RINOHeinrich1/onir-cms/commit/d6fd9214569d6e7e2a829493cc3ea06287f95272))
* **chatbot:** création assistée par IA ([#134](https://github.com/RINOHeinrich1/onir-cms/issues/134)) ([7b16dd9](https://github.com/RINOHeinrich1/onir-cms/commit/7b16dd9f6451b3b3a7ab2d0f36e7afc32598a134))
* **chatbot:** création atomique lien, configuration et connaissances ([#135](https://github.com/RINOHeinrich1/onir-cms/issues/135)) ([401f1a0](https://github.com/RINOHeinrich1/onir-cms/commit/401f1a095ce2bd7c8a3e040a4e44578f99f8f16c))
* **chatbot:** fallback heuristique à questions/réponses fermées ([#120](https://github.com/RINOHeinrich1/onir-cms/issues/120)) ([cd3c906](https://github.com/RINOHeinrich1/onir-cms/commit/cd3c906982b3219345de3c84b7c8097ca1fa1bd1))
* **chatbot:** missions, analyse d'intention et sources parallèles ([#211](https://github.com/RINOHeinrich1/onir-cms/issues/211)) ([056dc2e](https://github.com/RINOHeinrich1/onir-cms/commit/056dc2ef403120ba7eae7cb934df4fd618712b0e))
* **chatbot:** restaurer l'assistant IA sans legacy ([#175](https://github.com/RINOHeinrich1/onir-cms/issues/175)) ([2d509dc](https://github.com/RINOHeinrich1/onir-cms/commit/2d509dc45146b349f03e33832f62c0e920dbfc5c))
* **chatbots:** cartes de section homogènes ([#245](https://github.com/RINOHeinrich1/onir-cms/issues/245)) ([af4c2ff](https://github.com/RINOHeinrich1/onir-cms/commit/af4c2ff4d817e91ac882c2bbdae5ba8e13c63b07))
* **chatbots:** pages dédiées de configuration ([#226](https://github.com/RINOHeinrich1/onir-cms/issues/226)) ([1f6bd2f](https://github.com/RINOHeinrich1/onir-cms/commit/1f6bd2f287e58617f6351483df1de2ac0ada5395))
* **chatbots:** quotas de fiches et de tokens par chatbot ([#94](https://github.com/RINOHeinrich1/onir-cms/issues/94)) ([c038a4c](https://github.com/RINOHeinrich1/onir-cms/commit/c038a4c0ad272aecfbca8a07ec4c30fa80f45a0b))
* **chatbots:** rapprocher la page de la maquette ([#232](https://github.com/RINOHeinrich1/onir-cms/issues/232)) ([116d7e3](https://github.com/RINOHeinrich1/onir-cms/commit/116d7e3524d3c9afdad9c866e6374b53a51774ca))
* **chatbots:** sélection multiple et suppression groupée ([#157](https://github.com/RINOHeinrich1/onir-cms/issues/157)) ([011042d](https://github.com/RINOHeinrich1/onir-cms/commit/011042deffed55eac6fd0c2d7b81eca1b6267d6a))
* **chat:** longueur des réponses par chatbot ([#183](https://github.com/RINOHeinrich1/onir-cms/issues/183)) ([9f83dac](https://github.com/RINOHeinrich1/onir-cms/commit/9f83dacf1bad48f02bb9cd66dcf9fb5d50ff9fc9))
* **chat:** pièces jointes de prospection ([#39](https://github.com/RINOHeinrich1/onir-cms/issues/39)) ([5a3e4ad](https://github.com/RINOHeinrich1/onir-cms/commit/5a3e4ad244c82d14f09334fbb493dbbfd32e08d6))
* **ci:** ajouter Rapid Preprod ([#247](https://github.com/RINOHeinrich1/onir-cms/issues/247)) ([6194cd3](https://github.com/RINOHeinrich1/onir-cms/commit/6194cd3f79def8a2d32b456041c2e58299255daa))
* collecte semi-heuristique, fiches composées et UX de clôture ([#262](https://github.com/RINOHeinrich1/onir-cms/issues/262)) ([23fea92](https://github.com/RINOHeinrich1/onir-cms/commit/23fea92963cb10b5257e4c10be5787de8b2004b1))
* **compte:** paramètres regroupés dans le menu du profil ([#90](https://github.com/RINOHeinrich1/onir-cms/issues/90)) ([4f7a614](https://github.com/RINOHeinrich1/onir-cms/commit/4f7a61485c5a2b612e698d1b7c72156f7a9e0dd1))
* **connaissances:** cartes, détail et suppression groupée ([#151](https://github.com/RINOHeinrich1/onir-cms/issues/151)) ([139f003](https://github.com/RINOHeinrich1/onir-cms/commit/139f003bc38522fd2764c72cb71c84585b57028a))
* **connaissances:** filtre par portée ([#156](https://github.com/RINOHeinrich1/onir-cms/issues/156)) ([8a41236](https://github.com/RINOHeinrich1/onir-cms/commit/8a41236340713eb34201d2f91d4f03beaa0bbf9e))
* **conversations:** expérience chat, champs collectés et incidents ([#91](https://github.com/RINOHeinrich1/onir-cms/issues/91)) ([f2ed8cc](https://github.com/RINOHeinrich1/onir-cms/commit/f2ed8ccf62409c9cd75bf97d79f4604b2d1948c8))
* **conversations:** grouper l'inbox par chatbot ([#214](https://github.com/RINOHeinrich1/onir-cms/issues/214)) ([9e4dbeb](https://github.com/RINOHeinrich1/onir-cms/commit/9e4dbeb0969f7c2ac2c29be5e4104b999153c23f))
* **conversations:** inbox desktop et mobile ([#105](https://github.com/RINOHeinrich1/onir-cms/issues/105)) ([0a7edd7](https://github.com/RINOHeinrich1/onir-cms/commit/0a7edd767cf60fc3fa93f3dfce6ea56d690fe995))
* **conversations:** intervention humaine et opérateur chat ([#83](https://github.com/RINOHeinrich1/onir-cms/issues/83)) ([d4694b0](https://github.com/RINOHeinrich1/onir-cms/commit/d4694b067e26df18345c07947f90f63a748a7cf5))
* **dashboard:** alertes erreurs et expirations proches ([#173](https://github.com/RINOHeinrich1/onir-cms/issues/173)) ([7667c85](https://github.com/RINOHeinrich1/onir-cms/commit/7667c8573c3caed8b2a1d83282d92c85ca1f5d87))
* **db:** backfill des définitions de fiches ([#169](https://github.com/RINOHeinrich1/onir-cms/issues/169)) ([1ba82c0](https://github.com/RINOHeinrich1/onir-cms/commit/1ba82c07fe008011292b5a7e56431df704cea4e0))
* **db:** migration de masse des chatbots legacy ([#162](https://github.com/RINOHeinrich1/onir-cms/issues/162)) ([fd1bcf2](https://github.com/RINOHeinrich1/onir-cms/commit/fd1bcf2cd3de53b01c42668db73304b930400903))
* **domains:** séparer backoffice et liens publics ([#116](https://github.com/RINOHeinrich1/onir-cms/issues/116)) ([1acc823](https://github.com/RINOHeinrich1/onir-cms/commit/1acc823d345840fe24ce85ab91c7258bc39133c9))
* **fiches:** enregistrer une fiche de chatbot comme fiche réutilisable ([#179](https://github.com/RINOHeinrich1/onir-cms/issues/179)) ([52d7f80](https://github.com/RINOHeinrich1/onir-cms/commit/52d7f80aca6387d95ba992588696e9ba50c898cd))
* **fiches:** outils internes de recherche et statuts de qualification ([#203](https://github.com/RINOHeinrich1/onir-cms/issues/203)) ([c3c6895](https://github.com/RINOHeinrich1/onir-cms/commit/c3c6895e87b42b6d10f801a083d01314b8c65e30))
* **fiches:** portée par fiches de collecte et tag input ([#209](https://github.com/RINOHeinrich1/onir-cms/issues/209)) ([67bd9e4](https://github.com/RINOHeinrich1/onir-cms/commit/67bd9e44799af81fccd0ece587d45e2a9dbd7a3b))
* **fiches:** publier automatiquement les fiches des chatbots ([#180](https://github.com/RINOHeinrich1/onir-cms/issues/180)) ([fc58ba9](https://github.com/RINOHeinrich1/onir-cms/commit/fc58ba9b1977a92615b70373a938480fe1ee12e5))
* finaliser les UI chatbot et le dashboard IA ([#248](https://github.com/RINOHeinrich1/onir-cms/issues/248)) ([a3dfad4](https://github.com/RINOHeinrich1/onir-cms/commit/a3dfad4719ea84706143ee58c917d32e724743b2))
* **ia:** extraction structurée multi-fournisseurs ([#92](https://github.com/RINOHeinrich1/onir-cms/issues/92)) ([e340f8d](https://github.com/RINOHeinrich1/onir-cms/commit/e340f8dbe7e76e1131f43f8ba04915f16a2460fa))
* **ia:** profil de raisonnement configurable par fournisseur ([#93](https://github.com/RINOHeinrich1/onir-cms/issues/93)) ([ee7ca32](https://github.com/RINOHeinrich1/onir-cms/commit/ee7ca32b859c52e68534a03ad75ee702418084fe))
* **liens:** aperçus de templates et analyse des chatbots ([#272](https://github.com/RINOHeinrich1/onir-cms/issues/272)) ([69e2733](https://github.com/RINOHeinrich1/onir-cms/commit/69e2733536b06cf6754064a50c81a9280d37f332))
* **liens:** livrer le nouveau studio des paramètres d'affichage ([#295](https://github.com/RINOHeinrich1/onir-cms/issues/295)) ([a77708e](https://github.com/RINOHeinrich1/onir-cms/commit/a77708e2ef8e6c2ee82365c98bac772601f7f4b9))
* **links:** canaux de diffusion multiples (ADR-0041) ([#75](https://github.com/RINOHeinrich1/onir-cms/issues/75)) ([c0b6bee](https://github.com/RINOHeinrich1/onir-cms/commit/c0b6bee46f30872ae87dcefcd90c1c047e1f5be4))
* **links:** count public link visits ([#31](https://github.com/RINOHeinrich1/onir-cms/issues/31)) ([162b5aa](https://github.com/RINOHeinrich1/onir-cms/commit/162b5aa7486734e6a203d32dc8c533b2c9f89ff7))
* **modeles:** bascule entre vue cartes et tableau ([#79](https://github.com/RINOHeinrich1/onir-cms/issues/79)) ([67c2f86](https://github.com/RINOHeinrich1/onir-cms/commit/67c2f86170fab8a3a13e9e5c8e2be72e1643f977))
* **navigation:** boîte à outils responsive à droite du profil ([#89](https://github.com/RINOHeinrich1/onir-cms/issues/89)) ([33984cf](https://github.com/RINOHeinrich1/onir-cms/commit/33984cf718d2d6b0b3d79444fbb180aec92ff17a))
* **notifications:** cloche d'activité du dashboard ([#88](https://github.com/RINOHeinrich1/onir-cms/issues/88)) ([8e52b73](https://github.com/RINOHeinrich1/onir-cms/commit/8e52b73b5e0a8c51657a11ee3a20495c5f862b15))
* **platform:** authentification service-à-service et provisioning ([#274](https://github.com/RINOHeinrich1/onir-cms/issues/274)) ([a6a5b6f](https://github.com/RINOHeinrich1/onir-cms/commit/a6a5b6ff7f214f3d25f8ad6f2d881c4203740ef2))
* **platform:** webhooks sortants et secrets applicatifs ([#53](https://github.com/RINOHeinrich1/onir-cms/issues/53)) ([91599af](https://github.com/RINOHeinrich1/onir-cms/commit/91599afac5ac5ecf06b5c0b2ebc3cf08311479dc))
* **prospects:** groupement par chatbot et ajout manuel ([#270](https://github.com/RINOHeinrich1/onir-cms/issues/270)) ([b4a5bed](https://github.com/RINOHeinrich1/onir-cms/commit/b4a5bed7f0b288758b31df4f9a30ae5e22cee6b9))
* rate limiting IA, cache runtime et sécurité infra ([#255](https://github.com/RINOHeinrich1/onir-cms/issues/255)) ([c83eccd](https://github.com/RINOHeinrich1/onir-cms/commit/c83eccda48d72fe8a249e227597d53d03a1f0c85))
* refonte de la page chatbots et cartes pleine largeur ([#297](https://github.com/RINOHeinrich1/onir-cms/issues/297)) ([7de48bc](https://github.com/RINOHeinrich1/onir-cms/commit/7de48bce433fef5854666cdd20f50828e5fba2ed))
* **scalability:** stockage S3 et temps réel multi-instance ([#253](https://github.com/RINOHeinrich1/onir-cms/issues/253)) ([ea1162e](https://github.com/RINOHeinrich1/onir-cms/commit/ea1162ef1c40244a07b9a43e41032b841838b916))
* **site:** add legal notices and privacy policy ([#28](https://github.com/RINOHeinrich1/onir-cms/issues/28)) ([ac335fe](https://github.com/RINOHeinrich1/onir-cms/commit/ac335fec32fee5c0c37cd369ac3919e6cee8a3ad))
* **site:** launch the two ONIR CMS demo experiences ([#26](https://github.com/RINOHeinrich1/onir-cms/issues/26)) ([2dd8824](https://github.com/RINOHeinrich1/onir-cms/commit/2dd882431e354c2884cc23040808061acc38c4f2))
* **site:** rediriger la racine applicative vers la connexion ([#37](https://github.com/RINOHeinrich1/onir-cms/issues/37)) ([eb25ef8](https://github.com/RINOHeinrich1/onir-cms/commit/eb25ef87dfca1a6636354e630bc47d60f654f39c))
* **starter:** aligner le mode lien sur le chat par défaut ([#127](https://github.com/RINOHeinrich1/onir-cms/issues/127)) ([44edb5a](https://github.com/RINOHeinrich1/onir-cms/commit/44edb5ad57a7359347ecec3dfaea3d2d5d96f763))
* **starter:** formulaire de collecte dans le widget ([#131](https://github.com/RINOHeinrich1/onir-cms/issues/131)) ([02aeb1e](https://github.com/RINOHeinrich1/onir-cms/commit/02aeb1ea5462d565b4647d06b867369e5de5c4fc))
* **starter:** personnaliser le fallback heuristique ([#126](https://github.com/RINOHeinrich1/onir-cms/issues/126)) ([3a69fd1](https://github.com/RINOHeinrich1/onir-cms/commit/3a69fd175d0fb5991247ffa0148ebfb29ae418e9))
* **starter:** rendre le markdown dans le mode page ([#133](https://github.com/RINOHeinrich1/onir-cms/issues/133)) ([1470358](https://github.com/RINOHeinrich1/onir-cms/commit/1470358c73a7a99fa2ec385c48cd1ad46c59516a))
* **template:** image importable et logo assistant Starter ([#258](https://github.com/RINOHeinrich1/onir-cms/issues/258)) ([ddb2fa6](https://github.com/RINOHeinrich1/onir-cms/commit/ddb2fa6e6334e51f0a4994094ea213ddad063b09))
* **templates:** assistance IA de création des modèles ([#63](https://github.com/RINOHeinrich1/onir-cms/issues/63)) ([b81f115](https://github.com/RINOHeinrich1/onir-cms/commit/b81f115e7b603060a35915975a2b8b9dbcf6115a))
* **templates:** curseur d'inspection V1 + Natural World 1.1.0 ([#306](https://github.com/RINOHeinrich1/onir-cms/issues/306)) ([d868c5a](https://github.com/RINOHeinrich1/onir-cms/commit/d868c5af71150d657ea32a6bd3c3fbd647ecc226))
* **templates:** exposer le fallback heuristique au SDK ([#124](https://github.com/RINOHeinrich1/onir-cms/issues/124)) ([f8cbea9](https://github.com/RINOHeinrich1/onir-cms/commit/f8cbea999de58d32091306f365d8c414869c7a7e))
* **templates:** libérer les réglages du mode Simple ([#65](https://github.com/RINOHeinrich1/onir-cms/issues/65)) ([f1bc53f](https://github.com/RINOHeinrich1/onir-cms/commit/f1bc53f75a5bda2742331b5aeeadf6058312c2c0))
* **templates:** messages opérateur en temps réel et versions 1.4.1/4.45.2 ([#85](https://github.com/RINOHeinrich1/onir-cms/issues/85)) ([0172059](https://github.com/RINOHeinrich1/onir-cms/commit/017205924257937e112e55f0f0978355c00082fe))
* **templates:** paramétrer les couleurs du widget Starter ([#71](https://github.com/RINOHeinrich1/onir-cms/issues/71)) ([d70aa9e](https://github.com/RINOHeinrich1/onir-cms/commit/d70aa9e6da6b2e3b601919e848ef62236d58b68f))
* **templates:** personnaliser le titre et l'accueil du chatbot ([#73](https://github.com/RINOHeinrich1/onir-cms/issues/73)) ([e9f6b1e](https://github.com/RINOHeinrich1/onir-cms/commit/e9f6b1eec8732148c9497caa9c6db005599773a3))
* **templates:** pièces jointes dans Immersive 4.45.0 ([#47](https://github.com/RINOHeinrich1/onir-cms/issues/47)) ([e2d1e24](https://github.com/RINOHeinrich1/onir-cms/commit/e2d1e2485084f8183b0a302add7b8946569164e1))
* **templates:** rendre le formulaire de collecte fonctionnel ([#130](https://github.com/RINOHeinrich1/onir-cms/issues/130)) ([2c71ff5](https://github.com/RINOHeinrich1/onir-cms/commit/2c71ff5efb7f7173063ed27292afdcd1dc26f4d1))
* **templates:** soigner le widget du template Starter ([#70](https://github.com/RINOHeinrich1/onir-cms/issues/70)) ([bd88e7b](https://github.com/RINOHeinrich1/onir-cms/commit/bd88e7b0812565fd8a2b937efb62c52f6f05a555))
* **templates:** surface widget des liens de chat ([#67](https://github.com/RINOHeinrich1/onir-cms/issues/67)) ([307a82d](https://github.com/RINOHeinrich1/onir-cms/commit/307a82d44c0c5928aa52f811f4305eabe647d389))
* **ui:** actions rapides sur la vue globale ([#99](https://github.com/RINOHeinrich1/onir-cms/issues/99)) ([6be8d43](https://github.com/RINOHeinrich1/onir-cms/commit/6be8d43ac19abd06e8157f4dcebec27c7b58f0dc))
* **ui:** confirmation accessible et finitions mobiles ([#102](https://github.com/RINOHeinrich1/onir-cms/issues/102)) ([58e18a1](https://github.com/RINOHeinrich1/onir-cms/commit/58e18a1cc75db56b63837730bf44cdbec10ae507))
* **ui:** étape Outils dans la modification du chatbot ([#210](https://github.com/RINOHeinrich1/onir-cms/issues/210)) ([1e7408b](https://github.com/RINOHeinrich1/onir-cms/commit/1e7408bc3959b2451a987dd037e317c820db9207))
* **ui:** fée, groupement des leads et accès rapides chatbot ([#268](https://github.com/RINOHeinrich1/onir-cms/issues/268)) ([6f57ef4](https://github.com/RINOHeinrich1/onir-cms/commit/6f57ef4cf7ae73d5f0fa1f28318bf45606c8a6b5))
* **ui:** filtre origine multi-valeurs ([#104](https://github.com/RINOHeinrich1/onir-cms/issues/104)) ([63e6e0b](https://github.com/RINOHeinrich1/onir-cms/commit/63e6e0bd6f066d92589a41846351a1a5a4584458))
* **ui:** fusionner Configuration et Paramètres IA ([#201](https://github.com/RINOHeinrich1/onir-cms/issues/201)) ([ec55d74](https://github.com/RINOHeinrich1/onir-cms/commit/ec55d74bdbb6d60849301c261d4acf4f50e36b20))
* **ui:** IA et configuration dans le menu compte ([#200](https://github.com/RINOHeinrich1/onir-cms/issues/200)) ([f9dad60](https://github.com/RINOHeinrich1/onir-cms/commit/f9dad6045130ffd0ea873ca0a71d0adb90b2518d))
* **ui:** identité ONIR CMS et refonte des listes ([#97](https://github.com/RINOHeinrich1/onir-cms/issues/97)) ([704baca](https://github.com/RINOHeinrich1/onir-cms/commit/704baca6be1df93816118149d794141341fbe704))
* **ui:** Leads, fichiers et retours utilisateur ([#41](https://github.com/RINOHeinrich1/onir-cms/issues/41)) ([b5c3854](https://github.com/RINOHeinrich1/onir-cms/commit/b5c3854edbd6e8e5308b8bda0bcbb761bb6d954f))
* **ui:** liens membres et modale organisation ([#199](https://github.com/RINOHeinrich1/onir-cms/issues/199)) ([f62bed4](https://github.com/RINOHeinrich1/onir-cms/commit/f62bed4cfc051086978b0c88538f0c8d0766ce2c))
* **ui:** modale profils et action membre ([#197](https://github.com/RINOHeinrich1/onir-cms/issues/197)) ([1f114b0](https://github.com/RINOHeinrich1/onir-cms/commit/1f114b029ce4b123ec33409b8d49cf2faa05c0df))
* **ui:** notifications lues + aperçu standalone ([#171](https://github.com/RINOHeinrich1/onir-cms/issues/171)) ([4ca4270](https://github.com/RINOHeinrich1/onir-cms/commit/4ca427059dc500193a364457c67e790718b18f60))
* **ui:** organisations, membres et profils de limites ([#196](https://github.com/RINOHeinrich1/onir-cms/issues/196)) ([85dfabd](https://github.com/RINOHeinrich1/onir-cms/commit/85dfabd8a4bfd17dc109b3ae04b2f81ad5ad746e))
* **ui:** organiser les paramètres IA en onglets ([#100](https://github.com/RINOHeinrich1/onir-cms/issues/100)) ([1021212](https://github.com/RINOHeinrich1/onir-cms/commit/1021212a81d24923b9adcdde343e99969d97fe70))
* **ui:** pagination et filtre chatbot multi-valeurs ([#103](https://github.com/RINOHeinrich1/onir-cms/issues/103)) ([1765d57](https://github.com/RINOHeinrich1/onir-cms/commit/1765d570be55cb80da515639dfd7fa79cda32d89))
* **ui:** paramètres du compte unifiés ([#198](https://github.com/RINOHeinrich1/onir-cms/issues/198)) ([8c081f2](https://github.com/RINOHeinrich1/onir-cms/commit/8c081f271412ea4ea044b66495c4da8b53bddbe6))
* **ui:** recherche et cartes mobiles sur les listes restantes ([#101](https://github.com/RINOHeinrich1/onir-cms/issues/101)) ([fc45d4d](https://github.com/RINOHeinrich1/onir-cms/commit/fc45d4d74b25b0e0fc6b1ddd586f9f94e564c6d1))
* **ui:** trois onglets de configuration ([#202](https://github.com/RINOHeinrich1/onir-cms/issues/202)) ([8a21215](https://github.com/RINOHeinrich1/onir-cms/commit/8a21215dd005bf689c4d90c84a12aba9720d57f9))
* **web:** add public landing and plugin marketplace ([#22](https://github.com/RINOHeinrich1/onir-cms/issues/22)) ([f724013](https://github.com/RINOHeinrich1/onir-cms/commit/f724013fcaff67a33a3fff33f0fdcddb0286259e))
* **webhooks:** livrer les webhooks événementiels en bêta ([#293](https://github.com/RINOHeinrich1/onir-cms/issues/293)) ([cd1d24e](https://github.com/RINOHeinrich1/onir-cms/commit/cd1d24ea674c8bbb5252655bfc93f0f1f1b6f8c0))
* **webhooks:** webhooks sur fiches de collecte (ADR-0061) ([#159](https://github.com/RINOHeinrich1/onir-cms/issues/159)) ([ed15eb9](https://github.com/RINOHeinrich1/onir-cms/commit/ed15eb9a95ef203fc3fa1d0d435511a55850420c))


### Bug Fixes

* **ai:** accès runtime des clusters opaques ([#193](https://github.com/RINOHeinrich1/onir-cms/issues/193)) ([6e11de9](https://github.com/RINOHeinrich1/onir-cms/commit/6e11de9a06d23015e816f3e2a3a107a9b702ea55))
* **ai:** clusters opaques et modèles explicitement partagés ([#192](https://github.com/RINOHeinrich1/onir-cms/issues/192)) ([1f567db](https://github.com/RINOHeinrich1/onir-cms/commit/1f567dbc85424a8cec21406294e9367abb0b70bb))
* **ai:** défauts de provisioning et plafond global ([#191](https://github.com/RINOHeinrich1/onir-cms/issues/191)) ([8acd628](https://github.com/RINOHeinrich1/onir-cms/commit/8acd628d9fac0781ee7e1bc40419c66bc1b12fca))
* **ai:** profil de limites comme seule source de vérité ([#195](https://github.com/RINOHeinrich1/onir-cms/issues/195)) ([7e7f2d4](https://github.com/RINOHeinrich1/onir-cms/commit/7e7f2d4931d7c7c9abb8aca2ef3b19cfbc18f04d))
* **ai:** utiliser le défaut Assistant interne pour la création ([#136](https://github.com/RINOHeinrich1/onir-cms/issues/136)) ([6e8cb7c](https://github.com/RINOHeinrich1/onir-cms/commit/6e8cb7c4bfc8a1d94c8d49f81c653dd6adb4f978))
* **build:** auto-héberger Montserrat pour un build Turbopack fiable ([#86](https://github.com/RINOHeinrich1/onir-cms/issues/86)) ([62ec082](https://github.com/RINOHeinrich1/onir-cms/commit/62ec08251e6992dce69b92b5de58e5b5a74e820f))
* **build:** retry du téléchargement PostgreSQL ([#231](https://github.com/RINOHeinrich1/onir-cms/issues/231)) ([4eb714d](https://github.com/RINOHeinrich1/onir-cms/commit/4eb714d7df854490e6d38260e37fe13dccb55d6b))
* **chat:** activer explicitement l'outil de recherche par chatbot ([#205](https://github.com/RINOHeinrich1/onir-cms/issues/205)) ([a3edefd](https://github.com/RINOHeinrich1/onir-cms/commit/a3edefdf64df67bc57936a6faed4e4c09916652a))
* **chatbot-ai:** retenter avec plus de tokens et JSON structuré ([#178](https://github.com/RINOHeinrich1/onir-cms/issues/178)) ([cb152cb](https://github.com/RINOHeinrich1/onir-cms/commit/cb152cb855696bf69cce32fac82ed021b5afb58c))
* **chatbot:** afficher les connaissances en attente dans les données ([#147](https://github.com/RINOHeinrich1/onir-cms/issues/147)) ([9b4fa2a](https://github.com/RINOHeinrich1/onir-cms/commit/9b4fa2afabe4c6fafc1fd2244e3a83d3701727f5))
* **chatbot:** autoriser les chatbots de présentation sans fiche ([#122](https://github.com/RINOHeinrich1/onir-cms/issues/122)) ([10b7557](https://github.com/RINOHeinrich1/onir-cms/commit/10b75578d993916a9a6de57b3296354dbfb6e7a1))
* **chatbot:** conserver les connaissances du brouillon IA ([#144](https://github.com/RINOHeinrich1/onir-cms/issues/144)) ([5836220](https://github.com/RINOHeinrich1/onir-cms/commit/58362201211bc0f94b7be0a9fd62f28daf75580f))
* **chatbot:** convertir les select sans options en texte ([#139](https://github.com/RINOHeinrich1/onir-cms/issues/139)) ([42240ca](https://github.com/RINOHeinrich1/onir-cms/commit/42240ca82d8d722314a48bd9a78f325a5ad3df9c))
* **chatbot:** élargir la recherche de fiches sans résultat littéral ([#213](https://github.com/RINOHeinrich1/onir-cms/issues/213)) ([4822729](https://github.com/RINOHeinrich1/onir-cms/commit/4822729260a30d68baef31259ab6caba13f6427e))
* **chatbot:** intégrer les connaissances du site et des documents ([#142](https://github.com/RINOHeinrich1/onir-cms/issues/142)) ([5ad1f14](https://github.com/RINOHeinrich1/onir-cms/commit/5ad1f144e24129d0cddb749678c6c5a557c9ccad))
* **chatbot:** journaliser la question heuristique comme message utilisateur ([#123](https://github.com/RINOHeinrich1/onir-cms/issues/123)) ([a6ea5f1](https://github.com/RINOHeinrich1/onir-cms/commit/a6ea5f197804134be385d0db85b0249c08631a28))
* **chatbot:** persister la mission dans les brouillons ([#212](https://github.com/RINOHeinrich1/onir-cms/issues/212)) ([41301f1](https://github.com/RINOHeinrich1/onir-cms/commit/41301f1fd36c339179572a3d877f63b98ca80248))
* **chatbot:** remonter les erreurs du wizard en toast ([#137](https://github.com/RINOHeinrich1/onir-cms/issues/137)) ([21aed92](https://github.com/RINOHeinrich1/onir-cms/commit/21aed9278fa22fafa40a7608a1c2b66ab8fa969f))
* **chatbots:** carte IA de la page plein écran ([#230](https://github.com/RINOHeinrich1/onir-cms/issues/230)) ([30374db](https://github.com/RINOHeinrich1/onir-cms/commit/30374db96431a944bbc9afa5ae74fe93cb6ca3ec))
* **chatbots:** carte modèles IA ([#235](https://github.com/RINOHeinrich1/onir-cms/issues/235)) ([fbc6df0](https://github.com/RINOHeinrich1/onir-cms/commit/fbc6df0067b9c35afdef8fdaa4de9c52fb27ee53))
* **chatbots:** configuration en plein écran ([#227](https://github.com/RINOHeinrich1/onir-cms/issues/227)) ([f2458ba](https://github.com/RINOHeinrich1/onir-cms/commit/f2458ba61554c772ad57ff4413c93a86a2409f55))
* **chatbots:** détails sidebar et onglets ([#236](https://github.com/RINOHeinrich1/onir-cms/issues/236)) ([624bef3](https://github.com/RINOHeinrich1/onir-cms/commit/624bef3052dcee80a1744c250788cb735d31e397))
* **chatbots:** espacement des choix d'opération ([#239](https://github.com/RINOHeinrich1/onir-cms/issues/239)) ([cc26ba0](https://github.com/RINOHeinrich1/onir-cms/commit/cc26ba0b31d615713a5a287977a7849b2a8915f2))
* **chatbots:** finitions de la page plein écran ([#229](https://github.com/RINOHeinrich1/onir-cms/issues/229)) ([7e89e07](https://github.com/RINOHeinrich1/onir-cms/commit/7e89e07e48cdd469677a795eb6079e93a48a2ee1))
* **chatbots:** fond de la zone de travail ([#244](https://github.com/RINOHeinrich1/onir-cms/issues/244)) ([9078b14](https://github.com/RINOHeinrich1/onir-cms/commit/9078b14f3752ad545a3f01da6d3104cdf25010bf))
* **chatbots:** grille plein écran du wizard ([#228](https://github.com/RINOHeinrich1/onir-cms/issues/228)) ([2688883](https://github.com/RINOHeinrich1/onir-cms/commit/268888346359e849f44610ade302d83d074ce247))
* **chatbots:** header et fonds de la maquette ([#237](https://github.com/RINOHeinrich1/onir-cms/issues/237)) ([9dfaba6](https://github.com/RINOHeinrich1/onir-cms/commit/9dfaba693831c2f8c34be5379c4523fa3f4144ed))
* **chatbots:** Informer par défaut ([#246](https://github.com/RINOHeinrich1/onir-cms/issues/246)) ([d185324](https://github.com/RINOHeinrich1/onir-cms/commit/d1853248a27b88e365009984521d8852d022a07a))
* **chatbots:** onglets et choix de contenus ([#234](https://github.com/RINOHeinrich1/onir-cms/issues/234)) ([7c2f676](https://github.com/RINOHeinrich1/onir-cms/commit/7c2f6764c9594e66804f2d6dd2a40e7ac7f04cdc))
* **chatbots:** placer la création en tête de liste ([#298](https://github.com/RINOHeinrich1/onir-cms/issues/298)) ([a76f8bc](https://github.com/RINOHeinrich1/onir-cms/commit/a76f8bc4f17243ca1b98a1ae0d7a058b76925f7e))
* **chatbots:** propager le cluster IA partagé à la génération ([#220](https://github.com/RINOHeinrich1/onir-cms/issues/220)) ([df1589c](https://github.com/RINOHeinrich1/onir-cms/commit/df1589c9e3bf34c80c26d4ecf3cb77c1e96c700f))
* **chatbots:** rétablir l'onglet Fiches ([#233](https://github.com/RINOHeinrich1/onir-cms/issues/233)) ([833f9c3](https://github.com/RINOHeinrich1/onir-cms/commit/833f9c3b1e89788a4d2aa335e3150363d101019e))
* **chatbots:** sidebar blanche ([#238](https://github.com/RINOHeinrich1/onir-cms/issues/238)) ([63bffa3](https://github.com/RINOHeinrich1/onir-cms/commit/63bffa3664fe0093bb47940dbe25dcac2df378c6))
* **chatbots:** utiliser l'IA partagée pour la création assistée ([#219](https://github.com/RINOHeinrich1/onir-cms/issues/219)) ([3b1e722](https://github.com/RINOHeinrich1/onir-cms/commit/3b1e722ade61ca1b337213ccdf250aad1ae4ef95))
* **chatbot:** synchroniser le template widget depuis la page ([#138](https://github.com/RINOHeinrich1/onir-cms/issues/138)) ([0ef9dd5](https://github.com/RINOHeinrich1/onir-cms/commit/0ef9dd50f9075fe9a9072f52afa71d2fed26d485))
* **chatbot:** transmettre les connaissances en attente aux données ([#149](https://github.com/RINOHeinrich1/onir-cms/issues/149)) ([53c25a3](https://github.com/RINOHeinrich1/onir-cms/commit/53c25a39af9a2687f2ccd55e85c3732adaed3741))
* **chat:** fiabiliser la collecte des fiches de collecte ([#161](https://github.com/RINOHeinrich1/onir-cms/issues/161)) ([8e63266](https://github.com/RINOHeinrich1/onir-cms/commit/8e63266061480982d1eb6ac409faa1ea980ab197))
* **ci:** start the Next server for E2E ([#10](https://github.com/RINOHeinrich1/onir-cms/issues/10)) ([6d1b0f5](https://github.com/RINOHeinrich1/onir-cms/commit/6d1b0f5da2a86aa02eba171ba46b32b04adb43a9))
* **connaissances:** actions du détail accessibles ([#155](https://github.com/RINOHeinrich1/onir-cms/issues/155)) ([394989b](https://github.com/RINOHeinrich1/onir-cms/commit/394989b30adbc92ad560f387e0d9767a9883dd2c))
* **connaissances:** contenir le détail sur mobile ([#152](https://github.com/RINOHeinrich1/onir-cms/issues/152)) ([0e0b2da](https://github.com/RINOHeinrich1/onir-cms/commit/0e0b2da0e834f32b977b0c51e5443e2fc39a8d2e))
* **connaissances:** métadonnées du détail sur mobile ([#153](https://github.com/RINOHeinrich1/onir-cms/issues/153)) ([70f3abd](https://github.com/RINOHeinrich1/onir-cms/commit/70f3abd318c65fac2986e967de9d9ecbf57a5c4d))
* **connaissances:** prioriser les métadonnées du détail ([#154](https://github.com/RINOHeinrich1/onir-cms/issues/154)) ([7766430](https://github.com/RINOHeinrich1/onir-cms/commit/7766430ccc19420dc48fdc1d41a29abdfe3e9b30))
* conserver les paramètres compatibles au changement de template ([#266](https://github.com/RINOHeinrich1/onir-cms/issues/266)) ([fecb352](https://github.com/RINOHeinrich1/onir-cms/commit/fecb35289047c5aef9fb8b9d030ef87074acf314))
* **conversations:** ajuster l'inbox mobile ([#106](https://github.com/RINOHeinrich1/onir-cms/issues/106)) ([497afa5](https://github.com/RINOHeinrich1/onir-cms/commit/497afa5f69338855c6ba7a06fc59e9490b90afa2))
* **conversations:** liste mobile sans fil vide ([#107](https://github.com/RINOHeinrich1/onir-cms/issues/107)) ([61550c4](https://github.com/RINOHeinrich1/onir-cms/commit/61550c4dcac6fc5000f26202cb218bffca1f83d8))
* **conversations:** scroll de la liste dans la sidebar ([#108](https://github.com/RINOHeinrich1/onir-cms/issues/108)) ([46105d9](https://github.com/RINOHeinrich1/onir-cms/commit/46105d9682ff7117ac4d7e954eeadb7b4a20a995))
* **conversations:** unifier les menus et déplacer le résumé dans le panneau ([#110](https://github.com/RINOHeinrich1/onir-cms/issues/110)) ([e58c24c](https://github.com/RINOHeinrich1/onir-cms/commit/e58c24cdf8d7393809057491258ad7a90dc716fb))
* **conversations:** vue chatbots plein écran sur desktop ([#216](https://github.com/RINOHeinrich1/onir-cms/issues/216)) ([77a6196](https://github.com/RINOHeinrich1/onir-cms/commit/77a6196677066a800033c80deb8796137247d24b))
* **dashboard:** raccourcir les libellés des cartes d'erreur ([#174](https://github.com/RINOHeinrich1/onir-cms/issues/174)) ([fcc9556](https://github.com/RINOHeinrich1/onir-cms/commit/fcc9556708944bd2a658d91bba45a2fcfeac7eee))
* **fiche:** extraire le JSON de la réponse IA ([#69](https://github.com/RINOHeinrich1/onir-cms/issues/69)) ([0172bac](https://github.com/RINOHeinrich1/onir-cms/commit/0172bacb18f3f4a4babef2ea79e09296e1c88aa2))
* **ia:** remonter l'usage tokens sur le fournisseur configuré ([#95](https://github.com/RINOHeinrich1/onir-cms/issues/95)) ([fbc3b11](https://github.com/RINOHeinrich1/onir-cms/commit/fbc3b11577ee371a0fa5c881e6563433c197c5ac))
* **leads:** créer une fiche depuis une fiche de collecte ([#217](https://github.com/RINOHeinrich1/onir-cms/issues/217)) ([41d2124](https://github.com/RINOHeinrich1/onir-cms/commit/41d2124059751b276f62e9f0abc3589c61406969))
* **leads:** libeller les fiches sans prospect Ajout Manuel ([#218](https://github.com/RINOHeinrich1/onir-cms/issues/218)) ([48d02af](https://github.com/RINOHeinrich1/onir-cms/commit/48d02af2cc0a6ed2394063be5c01a84b4f0b2a99))
* **liens:** supprimer un chatbot avec ses conversations ([#176](https://github.com/RINOHeinrich1/onir-cms/issues/176)) ([620b574](https://github.com/RINOHeinrich1/onir-cms/commit/620b574c488a3155a0206f3b27050ee2946443e0))
* **links:** autoriser la suspension des deux canaux ([#76](https://github.com/RINOHeinrich1/onir-cms/issues/76)) ([48b1db0](https://github.com/RINOHeinrich1/onir-cms/commit/48b1db01d7625029814fb2768e33f052768dc97d))
* **notifications:** inclure les alertes dans « Tout marquer comme lu » ([#172](https://github.com/RINOHeinrich1/onir-cms/issues/172)) ([1b44415](https://github.com/RINOHeinrich1/onir-cms/commit/1b444152735cbe20890c97bc8086f93f1bf6459c))
* **pdf:** interpréter le Markdown inline des fiches ([#221](https://github.com/RINOHeinrich1/onir-cms/issues/221)) ([d755ebe](https://github.com/RINOHeinrich1/onir-cms/commit/d755ebea7de8bc734b7eefd372400fe091c8c9db))
* **preprod:** séparer le smoke applicatif de la landing ([#58](https://github.com/RINOHeinrich1/onir-cms/issues/58)) ([53e625e](https://github.com/RINOHeinrich1/onir-cms/commit/53e625eb8c0051f36bfc04b0e79155622589cff3))
* publication récursive des sous-fiches ([#264](https://github.com/RINOHeinrich1/onir-cms/issues/264)) ([4ef300b](https://github.com/RINOHeinrich1/onir-cms/commit/4ef300bf41e24806478b981103c7760d29081e53))
* **security:** ship Next.js 16.4.2 security updates ([#16](https://github.com/RINOHeinrich1/onir-cms/issues/16)) ([a3a408f](https://github.com/RINOHeinrich1/onir-cms/commit/a3a408f6169b9ce4f4ebfae21316034d025b7572))
* **starter:** déclarer modelForm pour la fiche de collecte ([#128](https://github.com/RINOHeinrich1/onir-cms/issues/128)) ([7158887](https://github.com/RINOHeinrich1/onir-cms/commit/7158887a7a29e1918d76b4694fa567da3083e9a5))
* **starter:** rendre le fil de discussion page scrollable ([#132](https://github.com/RINOHeinrich1/onir-cms/issues/132)) ([78c005c](https://github.com/RINOHeinrich1/onir-cms/commit/78c005cf84cbe6a85b1b2031cb2484c3f2f4b116))
* **templates:** attendre l'upload Immersive (4.45.1) ([#49](https://github.com/RINOHeinrich1/onir-cms/issues/49)) ([2a56b18](https://github.com/RINOHeinrich1/onir-cms/commit/2a56b1820206c17a86914de239fc022d9dadb7b5))
* **templates:** conserver les clés techniques existantes ([#45](https://github.com/RINOHeinrich1/onir-cms/issues/45)) ([403edc2](https://github.com/RINOHeinrich1/onir-cms/commit/403edc235aa1faacdfc83b3afc9fa61a1fa1e478))
* **templates:** empêcher le rechargement du formulaire IA ([#64](https://github.com/RINOHeinrich1/onir-cms/issues/64)) ([8aa2b00](https://github.com/RINOHeinrich1/onir-cms/commit/8aa2b00bf001d63cd8eda9446961a3d9078a9dce))
* **templates:** lire modelForm depuis la configuration chatbot ([#129](https://github.com/RINOHeinrich1/onir-cms/issues/129)) ([0afae40](https://github.com/RINOHeinrich1/onir-cms/commit/0afae40f19a29771cd40c2dbc7345d60cf9e3c30))
* **templates:** ouvrir le mode Simple quand les réglages existent ([#66](https://github.com/RINOHeinrich1/onir-cms/issues/66)) ([1ef10cb](https://github.com/RINOHeinrich1/onir-cms/commit/1ef10cb6b143d348e5a726db4de2bb81b4d17b91))
* **templates:** saisir ou coller une couleur hexadécimale ([#72](https://github.com/RINOHeinrich1/onir-cms/issues/72)) ([b72309f](https://github.com/RINOHeinrich1/onir-cms/commit/b72309fc3295b89674fdeca1ba0a336fc239d6db))
* **template:** utiliser l’URL publique des assets image ([#260](https://github.com/RINOHeinrich1/onir-cms/issues/260)) ([e58babb](https://github.com/RINOHeinrich1/onir-cms/commit/e58babbbd061600969b57ef5bab46435f4c40006))
* **ui:** afficher les menus d'actions au-dessus des cartes ([#112](https://github.com/RINOHeinrich1/onir-cms/issues/112)) ([7ae9ef6](https://github.com/RINOHeinrich1/onir-cms/commit/7ae9ef69537431301db981a106c9d4cfa06e45e4))
* **ui:** cartes mobiles pour prospects et fournisseurs IA ([#98](https://github.com/RINOHeinrich1/onir-cms/issues/98)) ([fdbd8b2](https://github.com/RINOHeinrich1/onir-cms/commit/fdbd8b27bb726a43f1512738f003ec9218340884))
* **ui:** dimensionner les cases des listes de fiches ([#208](https://github.com/RINOHeinrich1/onir-cms/issues/208)) ([eaa6723](https://github.com/RINOHeinrich1/onir-cms/commit/eaa6723fb1157979a5573b79ef7ab04c6e4144b4))
* **ui:** rendre le toggle de recherche cliquable ([#207](https://github.com/RINOHeinrich1/onir-cms/issues/207)) ([1c8d4e7](https://github.com/RINOHeinrich1/onir-cms/commit/1c8d4e7167950a3990e18b5edbbd710bf184cead))
* **ui:** succès en toasts ([#43](https://github.com/RINOHeinrich1/onir-cms/issues/43)) ([bb604a1](https://github.com/RINOHeinrich1/onir-cms/commit/bb604a192c09f935151a75fa9f658aa26e7c80f9))
* **ui:** toggle compact pour l'outil de recherche ([#206](https://github.com/RINOHeinrich1/onir-cms/issues/206)) ([6baff78](https://github.com/RINOHeinrich1/onir-cms/commit/6baff783815045a61bcd8dd5e147bd32bd23033e))
* **webhooks:** gérer le lookup DNS all:true (Node 22) ([#160](https://github.com/RINOHeinrich1/onir-cms/issues/160)) ([1bc7087](https://github.com/RINOHeinrich1/onir-cms/commit/1bc7087021e58a8928af5198a306181ecfea5cbf))
* **webhooks:** lire la clé de chiffrement depuis la configuration ([#55](https://github.com/RINOHeinrich1/onir-cms/issues/55)) ([fc7ff42](https://github.com/RINOHeinrich1/onir-cms/commit/fc7ff42af8c6efcab280de0ee3421d77e2fba0d7))
* **widget:** supprimer le doublon du premier message ([#186](https://github.com/RINOHeinrich1/onir-cms/issues/186)) ([253f654](https://github.com/RINOHeinrich1/onir-cms/commit/253f65462bfd7d84363ed61efe9f1c5f26c77d1d))
* **widget:** un aperçu fidèle sur un site hôte ([#177](https://github.com/RINOHeinrich1/onir-cms/issues/177)) ([bf262fb](https://github.com/RINOHeinrich1/onir-cms/commit/bf262fbef87050677f607d2c59d22a1535f27a4d))

## [0.38.26](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.25...v0.38.26) (2026-11-21)


### Features

* **aperçu:** remplacer les paramètres dans l’URL par une session tokenisée courte


### Documentation

* **adr:** sessions d’aperçu éphémères et token court


## [0.38.25](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.24...v0.38.25) (2026-11-21)


### Documentation

* **templates:** clés de schéma `object`/`array` valides à toute profondeur


## [0.38.24](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.23...v0.38.24) (2026-11-21)


### Features

* **templates:** cycle de vie des versions, désactivation et désinstallation sécurisée
* **liens:** masquer les onglets de paramètres vides


### Bug Fixes

* **templates:** détecter les imports incomplets et compenser les imports échoués
* **stockage:** expliciter les erreurs de stockage indisponible


### Documentation

* **adr:** cycle de vie des versions de templates
* **templates:** documenter les paramètres structurés `object` et `array`


## [0.38.23](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.22...v0.38.23) (2026-11-20)


### Documentation

* **templates:** expliciter le défaut obligatoire des paramètres image


## [0.38.22](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.21...v0.38.22) (2026-11-20)


### Bug Fixes

* **chatbots:** placer la carte de création en tête de liste


## [0.38.21](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.20...v0.38.21) (2026-11-20)


### Features

* **chatbots:** refonte de la page de gestion des chatbots
* **chatbots:** hero, filtres, onglets d'état et cartes enrichies
* **chatbots:** menu d'actions en bottom sheet sur mobile
* **listes:** conversion des tableaux en cartes pleine largeur


## [0.38.18](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.17...v0.38.18) (2026-11-19)


### Features

* **medias:** réglage d'illustration et conservation des limites
* **templates:** modes d'identification et interface OTP Starter
* **otp:** identification email et SMTP multi-tenant


### Documentation

* **adr:** identification email OTP et sémantique identificationModes
* **templates:** limite de paramètres portée à 64


## [0.38.17](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.16...v0.38.17) (2026-11-18)


### Features

* **medias:** illustrer jusqu'à 5 photos sur une demande visuelle


### Documentation

* **templates:** documenter médias et paramètres objet/tableau


## [0.38.16](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.15...v0.38.16) (2026-11-18)


### Features

* **loader:** logo ONIR respiration en remplacement du spinner


## [0.38.15](https://github.com/RINOHeinrich1/onir-cms/compare/v0.38.14...v0.38.15) (2026-11-18)


### Features

* **templates:** paramètres statiques structurés objets et tableaux (ADR-0095)


## [0.36.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.35.0...v0.36.0) (2026-11-12)


### Features

* API plateforme et quotas messages/stockage ([c04faa9](https://github.com/RINOHeinrich1/onir-cms/commit/c04faa9f73086f7867e3d85adad9ef9eddc2bdb3))
* **platform:** authentification service-à-service et provisioning ([#274](https://github.com/RINOHeinrich1/onir-cms/issues/274)) ([a6a5b6f](https://github.com/RINOHeinrich1/onir-cms/commit/a6a5b6ff7f214f3d25f8ad6f2d881c4203740ef2))

## [0.35.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.34.0...v0.35.0) (2026-11-10)


### Features

* **liens:** aperçus de templates et analyse des chatbots ([#272](https://github.com/RINOHeinrich1/onir-cms/issues/272)) ([69e2733](https://github.com/RINOHeinrich1/onir-cms/commit/69e2733536b06cf6754064a50c81a9280d37f332))
* **prospects:** groupement par chatbot et ajout manuel ([#270](https://github.com/RINOHeinrich1/onir-cms/issues/270)) ([b4a5bed](https://github.com/RINOHeinrich1/onir-cms/commit/b4a5bed7f0b288758b31df4f9a30ae5e22cee6b9))

## [0.34.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.33.2...v0.34.0) (2026-11-10)


### Features

* **ui:** fée, groupement des leads et accès rapides chatbot ([#268](https://github.com/RINOHeinrich1/onir-cms/issues/268)) ([6f57ef4](https://github.com/RINOHeinrich1/onir-cms/commit/6f57ef4cf7ae73d5f0fa1f28318bf45606c8a6b5))

## [0.33.2](https://github.com/RINOHeinrich1/onir-cms/compare/v0.33.1...v0.33.2) (2026-11-10)


### Bug Fixes

* conserver les paramètres compatibles au changement de template ([#266](https://github.com/RINOHeinrich1/onir-cms/issues/266)) ([fecb352](https://github.com/RINOHeinrich1/onir-cms/commit/fecb35289047c5aef9fb8b9d030ef87074acf314))

## [0.33.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.33.0...v0.33.1) (2026-11-09)


### Bug Fixes

* publication récursive des sous-fiches ([#264](https://github.com/RINOHeinrich1/onir-cms/issues/264)) ([4ef300b](https://github.com/RINOHeinrich1/onir-cms/commit/4ef300bf41e24806478b981103c7760d29081e53))

## [0.33.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.32.1...v0.33.0) (2026-11-09)


### Features

* collecte semi-heuristique, fiches composées et UX de clôture ([#262](https://github.com/RINOHeinrich1/onir-cms/issues/262)) ([23fea92](https://github.com/RINOHeinrich1/onir-cms/commit/23fea92963cb10b5257e4c10be5787de8b2004b1))

## [0.32.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.32.0...v0.32.1) (2026-11-09)


### Bug Fixes

* **template:** utiliser l’URL publique des assets image ([#260](https://github.com/RINOHeinrich1/onir-cms/issues/260)) ([e58babb](https://github.com/RINOHeinrich1/onir-cms/commit/e58babbbd061600969b57ef5bab46435f4c40006))

## [0.32.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.31.0...v0.32.0) (2026-11-09)


### Features

* **template:** image importable et logo assistant Starter ([#258](https://github.com/RINOHeinrich1/onir-cms/issues/258)) ([ddb2fa6](https://github.com/RINOHeinrich1/onir-cms/commit/ddb2fa6e6334e51f0a4994094ea213ddad063b09))

## [0.31.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.30.0...v0.31.0) (2026-11-09)


### Features

* rate limiting IA, cache runtime et sécurité infra ([#255](https://github.com/RINOHeinrich1/onir-cms/issues/255)) ([c83eccd](https://github.com/RINOHeinrich1/onir-cms/commit/c83eccda48d72fe8a249e227597d53d03a1f0c85))

## [0.30.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.29.0...v0.30.0) (2026-11-07)


### Features

* **scalability:** stockage S3 et temps réel multi-instance ([#253](https://github.com/RINOHeinrich1/onir-cms/issues/253)) ([ea1162e](https://github.com/RINOHeinrich1/onir-cms/commit/ea1162ef1c40244a07b9a43e41032b841838b916))

## [0.29.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.28.0...v0.29.0) (2026-11-07)


### Features

* **assistant:** import de connaissances et sélection média ([#251](https://github.com/RINOHeinrich1/onir-cms/issues/251)) ([f9c9c2e](https://github.com/RINOHeinrich1/onir-cms/commit/f9c9c2ef1db1d6846577088c868868f4224bbc1a))

## [0.28.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.27.0...v0.28.0) (2026-11-06)


### Features

* **assistant:** livrer le builder IA et les améliorations de création ([#249](https://github.com/RINOHeinrich1/onir-cms/issues/249)) ([7fbca7c](https://github.com/RINOHeinrich1/onir-cms/commit/7fbca7c08c0ec0b256d771aa93e69f7ef4b39217))

## [0.27.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.26.0...v0.27.0) (2026-11-06)


### Features

* **chatbots:** cartes de section homogènes ([#245](https://github.com/RINOHeinrich1/onir-cms/issues/245)) ([af4c2ff](https://github.com/RINOHeinrich1/onir-cms/commit/af4c2ff4d817e91ac882c2bbdae5ba8e13c63b07))
* **chatbots:** pages dédiées de configuration ([#226](https://github.com/RINOHeinrich1/onir-cms/issues/226)) ([1f6bd2f](https://github.com/RINOHeinrich1/onir-cms/commit/1f6bd2f287e58617f6351483df1de2ac0ada5395))
* **chatbots:** rapprocher la page de la maquette ([#232](https://github.com/RINOHeinrich1/onir-cms/issues/232)) ([116d7e3](https://github.com/RINOHeinrich1/onir-cms/commit/116d7e3524d3c9afdad9c866e6374b53a51774ca))
* **ci:** ajouter Rapid Preprod ([#247](https://github.com/RINOHeinrich1/onir-cms/issues/247)) ([6194cd3](https://github.com/RINOHeinrich1/onir-cms/commit/6194cd3f79def8a2d32b456041c2e58299255daa))
* finaliser les UI chatbot et le dashboard IA ([#248](https://github.com/RINOHeinrich1/onir-cms/issues/248)) ([a3dfad4](https://github.com/RINOHeinrich1/onir-cms/commit/a3dfad4719ea84706143ee58c917d32e724743b2))


### Bug Fixes

* **build:** retry du téléchargement PostgreSQL ([#231](https://github.com/RINOHeinrich1/onir-cms/issues/231)) ([4eb714d](https://github.com/RINOHeinrich1/onir-cms/commit/4eb714d7df854490e6d38260e37fe13dccb55d6b))
* **chatbots:** carte IA de la page plein écran ([#230](https://github.com/RINOHeinrich1/onir-cms/issues/230)) ([30374db](https://github.com/RINOHeinrich1/onir-cms/commit/30374db96431a944bbc9afa5ae74fe93cb6ca3ec))
* **chatbots:** carte modèles IA ([#235](https://github.com/RINOHeinrich1/onir-cms/issues/235)) ([fbc6df0](https://github.com/RINOHeinrich1/onir-cms/commit/fbc6df0067b9c35afdef8fdaa4de9c52fb27ee53))
* **chatbots:** configuration en plein écran ([#227](https://github.com/RINOHeinrich1/onir-cms/issues/227)) ([f2458ba](https://github.com/RINOHeinrich1/onir-cms/commit/f2458ba61554c772ad57ff4413c93a86a2409f55))
* **chatbots:** détails sidebar et onglets ([#236](https://github.com/RINOHeinrich1/onir-cms/issues/236)) ([624bef3](https://github.com/RINOHeinrich1/onir-cms/commit/624bef3052dcee80a1744c250788cb735d31e397))
* **chatbots:** espacement des choix d'opération ([#239](https://github.com/RINOHeinrich1/onir-cms/issues/239)) ([cc26ba0](https://github.com/RINOHeinrich1/onir-cms/commit/cc26ba0b31d615713a5a287977a7849b2a8915f2))
* **chatbots:** finitions de la page plein écran ([#229](https://github.com/RINOHeinrich1/onir-cms/issues/229)) ([7e89e07](https://github.com/RINOHeinrich1/onir-cms/commit/7e89e07e48cdd469677a795eb6079e93a48a2ee1))
* **chatbots:** fond de la zone de travail ([#244](https://github.com/RINOHeinrich1/onir-cms/issues/244)) ([9078b14](https://github.com/RINOHeinrich1/onir-cms/commit/9078b14f3752ad545a3f01da6d3104cdf25010bf))
* **chatbots:** grille plein écran du wizard ([#228](https://github.com/RINOHeinrich1/onir-cms/issues/228)) ([2688883](https://github.com/RINOHeinrich1/onir-cms/commit/268888346359e849f44610ade302d83d074ce247))
* **chatbots:** header et fonds de la maquette ([#237](https://github.com/RINOHeinrich1/onir-cms/issues/237)) ([9dfaba6](https://github.com/RINOHeinrich1/onir-cms/commit/9dfaba693831c2f8c34be5379c4523fa3f4144ed))
* **chatbots:** Informer par défaut ([#246](https://github.com/RINOHeinrich1/onir-cms/issues/246)) ([d185324](https://github.com/RINOHeinrich1/onir-cms/commit/d1853248a27b88e365009984521d8852d022a07a))
* **chatbots:** onglets et choix de contenus ([#234](https://github.com/RINOHeinrich1/onir-cms/issues/234)) ([7c2f676](https://github.com/RINOHeinrich1/onir-cms/commit/7c2f6764c9594e66804f2d6dd2a40e7ac7f04cdc))
* **chatbots:** propager le cluster IA partagé à la génération ([#220](https://github.com/RINOHeinrich1/onir-cms/issues/220)) ([df1589c](https://github.com/RINOHeinrich1/onir-cms/commit/df1589c9e3bf34c80c26d4ecf3cb77c1e96c700f))
* **chatbots:** rétablir l'onglet Fiches ([#233](https://github.com/RINOHeinrich1/onir-cms/issues/233)) ([833f9c3](https://github.com/RINOHeinrich1/onir-cms/commit/833f9c3b1e89788a4d2aa335e3150363d101019e))
* **chatbots:** sidebar blanche ([#238](https://github.com/RINOHeinrich1/onir-cms/issues/238)) ([63bffa3](https://github.com/RINOHeinrich1/onir-cms/commit/63bffa3664fe0093bb47940dbe25dcac2df378c6))
* **chatbots:** utiliser l'IA partagée pour la création assistée ([#219](https://github.com/RINOHeinrich1/onir-cms/issues/219)) ([3b1e722](https://github.com/RINOHeinrich1/onir-cms/commit/3b1e722ade61ca1b337213ccdf250aad1ae4ef95))
* **conversations:** vue chatbots plein écran sur desktop ([#216](https://github.com/RINOHeinrich1/onir-cms/issues/216)) ([77a6196](https://github.com/RINOHeinrich1/onir-cms/commit/77a6196677066a800033c80deb8796137247d24b))
* **leads:** créer une fiche depuis une fiche de collecte ([#217](https://github.com/RINOHeinrich1/onir-cms/issues/217)) ([41d2124](https://github.com/RINOHeinrich1/onir-cms/commit/41d2124059751b276f62e9f0abc3589c61406969))
* **leads:** libeller les fiches sans prospect Ajout Manuel ([#218](https://github.com/RINOHeinrich1/onir-cms/issues/218)) ([48d02af](https://github.com/RINOHeinrich1/onir-cms/commit/48d02af2cc0a6ed2394063be5c01a84b4f0b2a99))
* **pdf:** interpréter le Markdown inline des fiches ([#221](https://github.com/RINOHeinrich1/onir-cms/issues/221)) ([d755ebe](https://github.com/RINOHeinrich1/onir-cms/commit/d755ebea7de8bc734b7eefd372400fe091c8c9db))

## [0.25.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.24.0...v0.25.0) (2026-11-04)


### Features

* **ai:** profils de limites vivants ([#194](https://github.com/RINOHeinrich1/onir-cms/issues/194)) ([89bca86](https://github.com/RINOHeinrich1/onir-cms/commit/89bca8630f14ea6406b593a6f0f849608e105f62))
* **ai:** quotas, partage et offres plateforme ([#189](https://github.com/RINOHeinrich1/onir-cms/issues/189)) ([5db2ca7](https://github.com/RINOHeinrich1/onir-cms/commit/5db2ca780142338ee6d2ef299466b8cc8e95ea6b))
* **ui:** fusionner Configuration et Paramètres IA ([#201](https://github.com/RINOHeinrich1/onir-cms/issues/201)) ([ec55d74](https://github.com/RINOHeinrich1/onir-cms/commit/ec55d74bdbb6d60849301c261d4acf4f50e36b20))
* **ui:** IA et configuration dans le menu compte ([#200](https://github.com/RINOHeinrich1/onir-cms/issues/200)) ([f9dad60](https://github.com/RINOHeinrich1/onir-cms/commit/f9dad6045130ffd0ea873ca0a71d0adb90b2518d))
* **ui:** liens membres et modale organisation ([#199](https://github.com/RINOHeinrich1/onir-cms/issues/199)) ([f62bed4](https://github.com/RINOHeinrich1/onir-cms/commit/f62bed4cfc051086978b0c88538f0c8d0766ce2c))
* **ui:** modale profils et action membre ([#197](https://github.com/RINOHeinrich1/onir-cms/issues/197)) ([1f114b0](https://github.com/RINOHeinrich1/onir-cms/commit/1f114b029ce4b123ec33409b8d49cf2faa05c0df))
* **ui:** organisations, membres et profils de limites ([#196](https://github.com/RINOHeinrich1/onir-cms/issues/196)) ([85dfabd](https://github.com/RINOHeinrich1/onir-cms/commit/85dfabd8a4bfd17dc109b3ae04b2f81ad5ad746e))
* **ui:** paramètres du compte unifiés ([#198](https://github.com/RINOHeinrich1/onir-cms/issues/198)) ([8c081f2](https://github.com/RINOHeinrich1/onir-cms/commit/8c081f271412ea4ea044b66495c4da8b53bddbe6))
* **ui:** trois onglets de configuration ([#202](https://github.com/RINOHeinrich1/onir-cms/issues/202)) ([8a21215](https://github.com/RINOHeinrich1/onir-cms/commit/8a21215dd005bf689c4d90c84a12aba9720d57f9))


### Bug Fixes

* **ai:** accès runtime des clusters opaques ([#193](https://github.com/RINOHeinrich1/onir-cms/issues/193)) ([6e11de9](https://github.com/RINOHeinrich1/onir-cms/commit/6e11de9a06d23015e816f3e2a3a107a9b702ea55))
* **ai:** clusters opaques et modèles explicitement partagés ([#192](https://github.com/RINOHeinrich1/onir-cms/issues/192)) ([1f567db](https://github.com/RINOHeinrich1/onir-cms/commit/1f567dbc85424a8cec21406294e9367abb0b70bb))
* **ai:** défauts de provisioning et plafond global ([#191](https://github.com/RINOHeinrich1/onir-cms/issues/191)) ([8acd628](https://github.com/RINOHeinrich1/onir-cms/commit/8acd628d9fac0781ee7e1bc40419c66bc1b12fca))
* **ai:** profil de limites comme seule source de vérité ([#195](https://github.com/RINOHeinrich1/onir-cms/issues/195)) ([7e7f2d4](https://github.com/RINOHeinrich1/onir-cms/commit/7e7f2d4931d7c7c9abb8aca2ef3b19cfbc18f04d))

## [0.24.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.23.0...v0.24.0) (2026-11-04)


### Features

* **api-v1:** conversation et messages chatbot ([#187](https://github.com/RINOHeinrich1/onir-cms/issues/187)) ([55dee0b](https://github.com/RINOHeinrich1/onir-cms/commit/55dee0b2a350d6c0ae71e09239abce73e32150d7))

## [0.23.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.22.0...v0.23.0) (2026-11-04)


### Features

* **chat:** longueur des réponses par chatbot ([#183](https://github.com/RINOHeinrich1/onir-cms/issues/183)) ([9f83dac](https://github.com/RINOHeinrich1/onir-cms/commit/9f83dacf1bad48f02bb9cd66dcf9fb5d50ff9fc9))


### Bug Fixes

* **widget:** supprimer le doublon du premier message ([#186](https://github.com/RINOHeinrich1/onir-cms/issues/186)) ([253f654](https://github.com/RINOHeinrich1/onir-cms/commit/253f65462bfd7d84363ed61efe9f1c5f26c77d1d))

## [0.22.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.21.0...v0.22.0) (2026-11-04)


### Features

* **chatbot-ai:** préremplir les paramètres statiques du template ([#181](https://github.com/RINOHeinrich1/onir-cms/issues/181)) ([58dcb6e](https://github.com/RINOHeinrich1/onir-cms/commit/58dcb6e849e01b4c484cbcbd11213a3e26956f59))

## [0.21.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.20.3...v0.21.0) (2026-11-03)


### Features

* **chatbot:** restaurer l'assistant IA sans legacy ([#175](https://github.com/RINOHeinrich1/onir-cms/issues/175)) ([2d509dc](https://github.com/RINOHeinrich1/onir-cms/commit/2d509dc45146b349f03e33832f62c0e920dbfc5c))
* **chatbots:** sélection multiple et suppression groupée ([#157](https://github.com/RINOHeinrich1/onir-cms/issues/157)) ([011042d](https://github.com/RINOHeinrich1/onir-cms/commit/011042deffed55eac6fd0c2d7b81eca1b6267d6a))
* **connaissances:** cartes, détail et suppression groupée ([#151](https://github.com/RINOHeinrich1/onir-cms/issues/151)) ([139f003](https://github.com/RINOHeinrich1/onir-cms/commit/139f003bc38522fd2764c72cb71c84585b57028a))
* **connaissances:** filtre par portée ([#156](https://github.com/RINOHeinrich1/onir-cms/issues/156)) ([8a41236](https://github.com/RINOHeinrich1/onir-cms/commit/8a41236340713eb34201d2f91d4f03beaa0bbf9e))
* **dashboard:** alertes erreurs et expirations proches ([#173](https://github.com/RINOHeinrich1/onir-cms/issues/173)) ([7667c85](https://github.com/RINOHeinrich1/onir-cms/commit/7667c8573c3caed8b2a1d83282d92c85ca1f5d87))
* **db:** backfill des définitions de fiches ([#169](https://github.com/RINOHeinrich1/onir-cms/issues/169)) ([1ba82c0](https://github.com/RINOHeinrich1/onir-cms/commit/1ba82c07fe008011292b5a7e56431df704cea4e0))
* **db:** migration de masse des chatbots legacy ([#162](https://github.com/RINOHeinrich1/onir-cms/issues/162)) ([fd1bcf2](https://github.com/RINOHeinrich1/onir-cms/commit/fd1bcf2cd3de53b01c42668db73304b930400903))
* **fiches:** enregistrer une fiche de chatbot comme fiche réutilisable ([#179](https://github.com/RINOHeinrich1/onir-cms/issues/179)) ([52d7f80](https://github.com/RINOHeinrich1/onir-cms/commit/52d7f80aca6387d95ba992588696e9ba50c898cd))
* **fiches:** publier automatiquement les fiches des chatbots ([#180](https://github.com/RINOHeinrich1/onir-cms/issues/180)) ([fc58ba9](https://github.com/RINOHeinrich1/onir-cms/commit/fc58ba9b1977a92615b70373a938480fe1ee12e5))
* **ui:** notifications lues + aperçu standalone ([#171](https://github.com/RINOHeinrich1/onir-cms/issues/171)) ([4ca4270](https://github.com/RINOHeinrich1/onir-cms/commit/4ca427059dc500193a364457c67e790718b18f60))
* **webhooks:** webhooks sur fiches de collecte (ADR-0061) ([#159](https://github.com/RINOHeinrich1/onir-cms/issues/159)) ([ed15eb9](https://github.com/RINOHeinrich1/onir-cms/commit/ed15eb9a95ef203fc3fa1d0d435511a55850420c))


### Bug Fixes

* **chatbot-ai:** retenter avec plus de tokens et JSON structuré ([#178](https://github.com/RINOHeinrich1/onir-cms/issues/178)) ([cb152cb](https://github.com/RINOHeinrich1/onir-cms/commit/cb152cb855696bf69cce32fac82ed021b5afb58c))
* **chat:** fiabiliser la collecte des fiches de collecte ([#161](https://github.com/RINOHeinrich1/onir-cms/issues/161)) ([8e63266](https://github.com/RINOHeinrich1/onir-cms/commit/8e63266061480982d1eb6ac409faa1ea980ab197))
* **connaissances:** actions du détail accessibles ([#155](https://github.com/RINOHeinrich1/onir-cms/issues/155)) ([394989b](https://github.com/RINOHeinrich1/onir-cms/commit/394989b30adbc92ad560f387e0d9767a9883dd2c))
* **connaissances:** contenir le détail sur mobile ([#152](https://github.com/RINOHeinrich1/onir-cms/issues/152)) ([0e0b2da](https://github.com/RINOHeinrich1/onir-cms/commit/0e0b2da0e834f32b977b0c51e5443e2fc39a8d2e))
* **connaissances:** métadonnées du détail sur mobile ([#153](https://github.com/RINOHeinrich1/onir-cms/issues/153)) ([70f3abd](https://github.com/RINOHeinrich1/onir-cms/commit/70f3abd318c65fac2986e967de9d9ecbf57a5c4d))
* **connaissances:** prioriser les métadonnées du détail ([#154](https://github.com/RINOHeinrich1/onir-cms/issues/154)) ([7766430](https://github.com/RINOHeinrich1/onir-cms/commit/7766430ccc19420dc48fdc1d41a29abdfe3e9b30))
* **dashboard:** raccourcir les libellés des cartes d'erreur ([#174](https://github.com/RINOHeinrich1/onir-cms/issues/174)) ([fcc9556](https://github.com/RINOHeinrich1/onir-cms/commit/fcc9556708944bd2a658d91bba45a2fcfeac7eee))
* **liens:** supprimer un chatbot avec ses conversations ([#176](https://github.com/RINOHeinrich1/onir-cms/issues/176)) ([620b574](https://github.com/RINOHeinrich1/onir-cms/commit/620b574c488a3155a0206f3b27050ee2946443e0))
* **notifications:** inclure les alertes dans « Tout marquer comme lu » ([#172](https://github.com/RINOHeinrich1/onir-cms/issues/172)) ([1b44415](https://github.com/RINOHeinrich1/onir-cms/commit/1b444152735cbe20890c97bc8086f93f1bf6459c))
* **webhooks:** gérer le lookup DNS all:true (Node 22) ([#160](https://github.com/RINOHeinrich1/onir-cms/issues/160)) ([1bc7087](https://github.com/RINOHeinrich1/onir-cms/commit/1bc7087021e58a8928af5198a306181ecfea5cbf))
* **widget:** un aperçu fidèle sur un site hôte ([#177](https://github.com/RINOHeinrich1/onir-cms/issues/177)) ([bf262fb](https://github.com/RINOHeinrich1/onir-cms/commit/bf262fbef87050677f607d2c59d22a1535f27a4d))

## [0.20.3](https://github.com/RINOHeinrich1/onir-cms/compare/v0.20.2...v0.20.3) (2026-11-02)


### Bug Fixes

* **chatbot:** transmettre les connaissances en attente à l'étape Données

## [0.20.2](https://github.com/RINOHeinrich1/onir-cms/compare/v0.20.1...v0.20.2) (2026-11-02)


### Bug Fixes

* **chatbot:** afficher et sélectionner les connaissances du site dans les brouillons
* **chatbot:** conserver les connaissances en attente jusqu'à la création finale

## [0.20.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.20.0...v0.20.1) (2026-11-02)


### Bug Fixes

* **chatbot:** conserver les connaissances site/documents dans les brouillons
* **chatbot:** sélectionner les connaissances créées au lieu de toutes les données globales
* **chatbot:** afficher Terminer dès que la configuration est valide
* **chatbot:** actualiser connaissances, photothèque et liens dans le modal
* **chatbot:** type standard par défaut et libellé « Générer le chatbot »

## [0.20.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.19.0...v0.20.0) (2026-11-01)


### Features

* **chatbot:** création assistée par IA avec fiche, fallback et connaissances
* **chatbot:** création atomique du lien, de la configuration et des connaissances
* **starter:** rendu Markdown, chat page scrollable et formulaire de collecte
* **templates:** capacité de fallback personnalisable et SDK 0.2.0

### Bug Fixes

* **chatbot:** erreurs du wizard remontées en toast
* **chatbot:** synchronisation du template widget depuis la page
* **chatbot:** conversion des selects sans options en texte
* **ai:** utilisation du défaut Assistant interne pour la création

## [0.19.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.18.0...v0.19.0) (2026-10-29)


### Features

* **domains:** séparer backoffice et liens publics ([#116](https://github.com/RINOHeinrich1/onir-cms/issues/116)) ([1acc823](https://github.com/RINOHeinrich1/onir-cms/commit/1acc823d345840fe24ce85ab91c7258bc39133c9))

## [0.18.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.17.2...v0.18.0) (2026-10-29)


### Features

* **ai:** finaliser les usages IA, clusters et parcours chatbot ([#114](https://github.com/RINOHeinrich1/onir-cms/issues/114)) ([9baadbb](https://github.com/RINOHeinrich1/onir-cms/commit/9baadbb1db3f1ae6a18a2da531bee97c33e4f9f4))

## [0.17.2](https://github.com/RINOHeinrich1/onir-cms/compare/v0.17.1...v0.17.2) (2026-10-29)


### Bug Fixes

* **ui:** afficher les menus d'actions au-dessus des cartes ([#112](https://github.com/RINOHeinrich1/onir-cms/issues/112)) ([7ae9ef6](https://github.com/RINOHeinrich1/onir-cms/commit/7ae9ef69537431301db981a106c9d4cfa06e45e4))

## [0.17.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.17.0...v0.17.1) (2026-10-29)


### Bug Fixes

* **conversations:** unifier les menus et déplacer le résumé dans le panneau ([#110](https://github.com/RINOHeinrich1/onir-cms/issues/110)) ([e58c24c](https://github.com/RINOHeinrich1/onir-cms/commit/e58c24cdf8d7393809057491258ad7a90dc716fb))

## [0.17.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.16.0...v0.17.0) (2026-10-29)


### Features

* chatbot config-only, résumés, audits et préparation production ([#109](https://github.com/RINOHeinrich1/onir-cms/issues/109)) ([bf5f68a](https://github.com/RINOHeinrich1/onir-cms/commit/bf5f68ab94bc821165dc198c67fd6beeb68aed46))
* **chatbots:** quotas de fiches et de tokens par chatbot ([#94](https://github.com/RINOHeinrich1/onir-cms/issues/94)) ([c038a4c](https://github.com/RINOHeinrich1/onir-cms/commit/c038a4c0ad272aecfbca8a07ec4c30fa80f45a0b))
* **compte:** paramètres regroupés dans le menu du profil ([#90](https://github.com/RINOHeinrich1/onir-cms/issues/90)) ([4f7a614](https://github.com/RINOHeinrich1/onir-cms/commit/4f7a61485c5a2b612e698d1b7c72156f7a9e0dd1))
* **conversations:** expérience chat, champs collectés et incidents ([#91](https://github.com/RINOHeinrich1/onir-cms/issues/91)) ([f2ed8cc](https://github.com/RINOHeinrich1/onir-cms/commit/f2ed8ccf62409c9cd75bf97d79f4604b2d1948c8))
* **conversations:** inbox desktop et mobile ([#105](https://github.com/RINOHeinrich1/onir-cms/issues/105)) ([0a7edd7](https://github.com/RINOHeinrich1/onir-cms/commit/0a7edd767cf60fc3fa93f3dfce6ea56d690fe995))
* **conversations:** intervention humaine et opérateur chat ([#83](https://github.com/RINOHeinrich1/onir-cms/issues/83)) ([d4694b0](https://github.com/RINOHeinrich1/onir-cms/commit/d4694b067e26df18345c07947f90f63a748a7cf5))
* **ia:** extraction structurée multi-fournisseurs ([#92](https://github.com/RINOHeinrich1/onir-cms/issues/92)) ([e340f8d](https://github.com/RINOHeinrich1/onir-cms/commit/e340f8dbe7e76e1131f43f8ba04915f16a2460fa))
* **ia:** profil de raisonnement configurable par fournisseur ([#93](https://github.com/RINOHeinrich1/onir-cms/issues/93)) ([ee7ca32](https://github.com/RINOHeinrich1/onir-cms/commit/ee7ca32b859c52e68534a03ad75ee702418084fe))
* **navigation:** boîte à outils responsive à droite du profil ([#89](https://github.com/RINOHeinrich1/onir-cms/issues/89)) ([33984cf](https://github.com/RINOHeinrich1/onir-cms/commit/33984cf718d2d6b0b3d79444fbb180aec92ff17a))
* **notifications:** cloche d'activité du dashboard ([#88](https://github.com/RINOHeinrich1/onir-cms/issues/88)) ([8e52b73](https://github.com/RINOHeinrich1/onir-cms/commit/8e52b73b5e0a8c51657a11ee3a20495c5f862b15))
* **templates:** messages opérateur en temps réel et versions 1.4.1/4.45.2 ([#85](https://github.com/RINOHeinrich1/onir-cms/issues/85)) ([0172059](https://github.com/RINOHeinrich1/onir-cms/commit/017205924257937e112e55f0f0978355c00082fe))
* **ui:** actions rapides sur la vue globale ([#99](https://github.com/RINOHeinrich1/onir-cms/issues/99)) ([6be8d43](https://github.com/RINOHeinrich1/onir-cms/commit/6be8d43ac19abd06e8157f4dcebec27c7b58f0dc))
* **ui:** confirmation accessible et finitions mobiles ([#102](https://github.com/RINOHeinrich1/onir-cms/issues/102)) ([58e18a1](https://github.com/RINOHeinrich1/onir-cms/commit/58e18a1cc75db56b63837730bf44cdbec10ae507))
* **ui:** filtre origine multi-valeurs ([#104](https://github.com/RINOHeinrich1/onir-cms/issues/104)) ([63e6e0b](https://github.com/RINOHeinrich1/onir-cms/commit/63e6e0bd6f066d92589a41846351a1a5a4584458))
* **ui:** identité ONIR CMS et refonte des listes ([#97](https://github.com/RINOHeinrich1/onir-cms/issues/97)) ([704baca](https://github.com/RINOHeinrich1/onir-cms/commit/704baca6be1df93816118149d794141341fbe704))
* **ui:** organiser les paramètres IA en onglets ([#100](https://github.com/RINOHeinrich1/onir-cms/issues/100)) ([1021212](https://github.com/RINOHeinrich1/onir-cms/commit/1021212a81d24923b9adcdde343e99969d97fe70))
* **ui:** pagination et filtre chatbot multi-valeurs ([#103](https://github.com/RINOHeinrich1/onir-cms/issues/103)) ([1765d57](https://github.com/RINOHeinrich1/onir-cms/commit/1765d570be55cb80da515639dfd7fa79cda32d89))
* **ui:** recherche et cartes mobiles sur les listes restantes ([#101](https://github.com/RINOHeinrich1/onir-cms/issues/101)) ([fc45d4d](https://github.com/RINOHeinrich1/onir-cms/commit/fc45d4d74b25b0e0fc6b1ddd586f9f94e564c6d1))


### Bug Fixes

* **build:** auto-héberger Montserrat pour un build Turbopack fiable ([#86](https://github.com/RINOHeinrich1/onir-cms/issues/86)) ([62ec082](https://github.com/RINOHeinrich1/onir-cms/commit/62ec08251e6992dce69b92b5de58e5b5a74e820f))
* **conversations:** ajuster l'inbox mobile ([#106](https://github.com/RINOHeinrich1/onir-cms/issues/106)) ([497afa5](https://github.com/RINOHeinrich1/onir-cms/commit/497afa5f69338855c6ba7a06fc59e9490b90afa2))
* **conversations:** liste mobile sans fil vide ([#107](https://github.com/RINOHeinrich1/onir-cms/issues/107)) ([61550c4](https://github.com/RINOHeinrich1/onir-cms/commit/61550c4dcac6fc5000f26202cb218bffca1f83d8))
* **conversations:** scroll de la liste dans la sidebar ([#108](https://github.com/RINOHeinrich1/onir-cms/issues/108)) ([46105d9](https://github.com/RINOHeinrich1/onir-cms/commit/46105d9682ff7117ac4d7e954eeadb7b4a20a995))
* **ia:** remonter l'usage tokens sur le fournisseur configuré ([#95](https://github.com/RINOHeinrich1/onir-cms/issues/95)) ([fbc3b11](https://github.com/RINOHeinrich1/onir-cms/commit/fbc3b11577ee371a0fa5c881e6563433c197c5ac))
* **ui:** cartes mobiles pour prospects et fournisseurs IA ([#98](https://github.com/RINOHeinrich1/onir-cms/issues/98)) ([fdbd8b2](https://github.com/RINOHeinrich1/onir-cms/commit/fdbd8b27bb726a43f1512738f003ec9218340884))

## [0.16.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.15.0...v0.16.0) (2026-10-27)


### Features

* **api:** API publique v1 et Swagger authentifié ([#82](https://github.com/RINOHeinrich1/onir-cms/issues/82)) ([8000ece](https://github.com/RINOHeinrich1/onir-cms/commit/8000ecea27c97d1432027933d6bb8f6afdc61413))
* **modeles:** bascule entre vue cartes et tableau ([#79](https://github.com/RINOHeinrich1/onir-cms/issues/79)) ([67c2f86](https://github.com/RINOHeinrich1/onir-cms/commit/67c2f86170fab8a3a13e9e5c8e2be72e1643f977))

## [0.15.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.14.0...v0.15.0) (2026-10-27)


### Features

* **links:** canaux de diffusion multiples (ADR-0041) ([#75](https://github.com/RINOHeinrich1/onir-cms/issues/75)) ([c0b6bee](https://github.com/RINOHeinrich1/onir-cms/commit/c0b6bee46f30872ae87dcefcd90c1c047e1f5be4))
* **templates:** paramétrer les couleurs du widget Starter ([#71](https://github.com/RINOHeinrich1/onir-cms/issues/71)) ([d70aa9e](https://github.com/RINOHeinrich1/onir-cms/commit/d70aa9e6da6b2e3b601919e848ef62236d58b68f))
* **templates:** personnaliser le titre et l'accueil du chatbot ([#73](https://github.com/RINOHeinrich1/onir-cms/issues/73)) ([e9f6b1e](https://github.com/RINOHeinrich1/onir-cms/commit/e9f6b1eec8732148c9497caa9c6db005599773a3))
* **templates:** soigner le widget du template Starter ([#70](https://github.com/RINOHeinrich1/onir-cms/issues/70)) ([bd88e7b](https://github.com/RINOHeinrich1/onir-cms/commit/bd88e7b0812565fd8a2b937efb62c52f6f05a555))
* **templates:** surface widget des liens de chat ([#67](https://github.com/RINOHeinrich1/onir-cms/issues/67)) ([307a82d](https://github.com/RINOHeinrich1/onir-cms/commit/307a82d44c0c5928aa52f811f4305eabe647d389))


### Bug Fixes

* **fiche:** extraire le JSON de la réponse IA ([#69](https://github.com/RINOHeinrich1/onir-cms/issues/69)) ([0172bac](https://github.com/RINOHeinrich1/onir-cms/commit/0172bacb18f3f4a4babef2ea79e09296e1c88aa2))
* **links:** autoriser la suspension des deux canaux ([#76](https://github.com/RINOHeinrich1/onir-cms/issues/76)) ([48b1db0](https://github.com/RINOHeinrich1/onir-cms/commit/48b1db01d7625029814fb2768e33f052768dc97d))
* **templates:** saisir ou coller une couleur hexadécimale ([#72](https://github.com/RINOHeinrich1/onir-cms/issues/72)) ([b72309f](https://github.com/RINOHeinrich1/onir-cms/commit/b72309fc3295b89674fdeca1ba0a336fc239d6db))

## [0.14.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.13.1...v0.14.0) (2026-10-27)


### Features

* **templates:** assistance IA de création des modèles ([#63](https://github.com/RINOHeinrich1/onir-cms/issues/63)) ([b81f115](https://github.com/RINOHeinrich1/onir-cms/commit/b81f115e7b603060a35915975a2b8b9dbcf6115a))
* **templates:** libérer les réglages du mode Simple ([#65](https://github.com/RINOHeinrich1/onir-cms/issues/65)) ([f1bc53f](https://github.com/RINOHeinrich1/onir-cms/commit/f1bc53f75a5bda2742331b5aeeadf6058312c2c0))


### Bug Fixes

* **preprod:** séparer le smoke applicatif de la landing ([#58](https://github.com/RINOHeinrich1/onir-cms/issues/58)) ([53e625e](https://github.com/RINOHeinrich1/onir-cms/commit/53e625eb8c0051f36bfc04b0e79155622589cff3))
* **templates:** empêcher le rechargement du formulaire IA ([#64](https://github.com/RINOHeinrich1/onir-cms/issues/64)) ([8aa2b00](https://github.com/RINOHeinrich1/onir-cms/commit/8aa2b00bf001d63cd8eda9446961a3d9078a9dce))
* **templates:** ouvrir le mode Simple quand les réglages existent ([#66](https://github.com/RINOHeinrich1/onir-cms/issues/66)) ([1ef10cb](https://github.com/RINOHeinrich1/onir-cms/commit/1ef10cb6b143d348e5a726db4de2bb81b4d17b91))

## [0.13.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.13.0...v0.13.1) (2026-10-26)


### Bug Fixes

* **webhooks:** lire la clé de chiffrement depuis la configuration ([#55](https://github.com/RINOHeinrich1/onir-cms/issues/55)) ([fc7ff42](https://github.com/RINOHeinrich1/onir-cms/commit/fc7ff42af8c6efcab280de0ee3421d77e2fba0d7))

## [0.13.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.12.0...v0.13.0) (2026-10-26)


### Features

* **platform:** webhooks sortants et secrets applicatifs ([#53](https://github.com/RINOHeinrich1/onir-cms/issues/53)) ([91599af](https://github.com/RINOHeinrich1/onir-cms/commit/91599afac5ac5ecf06b5c0b2ebc3cf08311479dc))

## [0.12.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.11.1...v0.12.0) (2026-10-26)


### Features

* **api:** clés API et recherche de fiches ([#51](https://github.com/RINOHeinrich1/onir-cms/issues/51)) ([7f36a9e](https://github.com/RINOHeinrich1/onir-cms/commit/7f36a9e0b8f4eb323e3355b61d570fa1489949fc))

## [0.11.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.11.0...v0.11.1) (2026-10-25)


### Bug Fixes

* **templates:** attendre l'upload Immersive (4.45.1) ([#49](https://github.com/RINOHeinrich1/onir-cms/issues/49)) ([2a56b18](https://github.com/RINOHeinrich1/onir-cms/commit/2a56b1820206c17a86914de239fc022d9dadb7b5))

## [0.11.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.10.2...v0.11.0) (2026-10-25)


### Features

* **templates:** pièces jointes dans Immersive 4.45.0 ([#47](https://github.com/RINOHeinrich1/onir-cms/issues/47)) ([e2d1e24](https://github.com/RINOHeinrich1/onir-cms/commit/e2d1e2485084f8183b0a302add7b8946569164e1))

## [0.10.2](https://github.com/RINOHeinrich1/onir-cms/compare/v0.10.1...v0.10.2) (2026-10-25)


### Bug Fixes

* **templates:** conserver les clés techniques existantes ([#45](https://github.com/RINOHeinrich1/onir-cms/issues/45)) ([403edc2](https://github.com/RINOHeinrich1/onir-cms/commit/403edc235aa1faacdfc83b3afc9fa61a1fa1e478))

## [0.10.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.10.0...v0.10.1) (2026-10-25)


### Bug Fixes

* **ui:** succès en toasts ([#43](https://github.com/RINOHeinrich1/onir-cms/issues/43)) ([bb604a1](https://github.com/RINOHeinrich1/onir-cms/commit/bb604a192c09f935151a75fa9f658aa26e7c80f9))

## [0.10.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.9.0...v0.10.0) (2026-10-25)


### Features

* **ui:** Leads, fichiers et retours utilisateur ([#41](https://github.com/RINOHeinrich1/onir-cms/issues/41)) ([b5c3854](https://github.com/RINOHeinrich1/onir-cms/commit/b5c3854edbd6e8e5308b8bda0bcbb761bb6d954f))

## [0.9.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.8.0...v0.9.0) (2026-10-25)


### Features

* **chat:** pièces jointes de prospection ([#39](https://github.com/RINOHeinrich1/onir-cms/issues/39)) ([5a3e4ad](https://github.com/RINOHeinrich1/onir-cms/commit/5a3e4ad244c82d14f09334fbb493dbbfd32e08d6))

## [0.8.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.7.0...v0.8.0) (2026-10-25)


### Features

* **site:** rediriger la racine applicative vers la connexion ([#37](https://github.com/RINOHeinrich1/onir-cms/issues/37)) ([eb25ef8](https://github.com/RINOHeinrich1/onir-cms/commit/eb25ef87dfca1a6636354e630bc47d60f654f39c))

## [0.7.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.6.0...v0.7.0) (2026-10-24)


### Features

* **chat:** add anonymous visitor identification mode ([#34](https://github.com/RINOHeinrich1/onir-cms/issues/34)) ([44a718b](https://github.com/RINOHeinrich1/onir-cms/commit/44a718b6009c7405a5b7ab0997f60e9f8899a080))

## [0.6.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.5.0...v0.6.0) (2026-10-24)


### Features

* **links:** count public link visits ([#31](https://github.com/RINOHeinrich1/onir-cms/issues/31)) ([162b5aa](https://github.com/RINOHeinrich1/onir-cms/commit/162b5aa7486734e6a203d32dc8c533b2c9f89ff7))

## [0.5.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.4.0...v0.5.0) (2026-10-24)


### Features

* **site:** add legal notices and privacy policy ([#28](https://github.com/RINOHeinrich1/onir-cms/issues/28)) ([ac335fe](https://github.com/RINOHeinrich1/onir-cms/commit/ac335fec32fee5c0c37cd369ac3919e6cee8a3ad))

## [0.4.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.3.0...v0.4.0) (2026-10-24)


### Features

* **site:** launch the two ONIR CMS demo experiences ([#26](https://github.com/RINOHeinrich1/onir-cms/issues/26)) ([2dd8824](https://github.com/RINOHeinrich1/onir-cms/commit/2dd882431e354c2884cc23040808061acc38c4f2))

## [0.3.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.2.0...v0.3.0) (2026-10-23)


### Features

* **web:** add public landing and plugin marketplace ([#22](https://github.com/RINOHeinrich1/onir-cms/issues/22)) ([f724013](https://github.com/RINOHeinrich1/onir-cms/commit/f724013fcaff67a33a3fff33f0fdcddb0286259e))

## [0.2.0](https://github.com/RINOHeinrich1/onir-cms/compare/v0.1.1...v0.2.0) (2026-10-23)


### Features

* **brand:** replace header logo with ONIR CMS ([#20](https://github.com/RINOHeinrich1/onir-cms/issues/20)) ([631ee55](https://github.com/RINOHeinrich1/onir-cms/commit/631ee55e5a2ca1f2f4c412ab073c9133fbe30666))

## [0.1.1](https://github.com/RINOHeinrich1/onir-cms/compare/v0.1.0...v0.1.1) (2026-10-23)


### Bug Fixes

* **security:** ship Next.js 16.4.2 security updates ([#16](https://github.com/RINOHeinrich1/onir-cms/issues/16)) ([a3a408f](https://github.com/RINOHeinrich1/onir-cms/commit/a3a408f6169b9ce4f4ebfae21316034d025b7572))

## [Unreleased]

## [0.1.0] - 2026-10-23

### Changed

- La clôture du template immersif est générée procéduralement ; aucun asset client n'est distribué.
- Les images de release sont publiées sur GHCR sous `ghcr.io/rinoheinrich1/onir-cms`.

### Added

- Première publication open source du cœur ONIR CMS sous licence MIT.
- Authentification, rôles RBAC et gestion des organisations.
- Liens de chat publics, consentement et suivi des conversations.
- Modèles de raisonnement, fiches de prospection et export PDF.
- Fournisseurs IA OpenAI-compatible et catalogue de modèles.
- Connaissances, photothèque, liens et sources par lien de chat.
- SDK de templates visuels et template immersif 3D.
- Documentation d'auto-hébergement, images GHCR et CI publique.
