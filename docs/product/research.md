# pr-matrix Primary-Source Research

Date: 2026-12-29
Phase: `itp-research`
Scope: Verify GitHub API contracts, rate limits, CI/webhook behavior, forked-PR security boundaries, runtime/SDK options, and deterministic diff similarity techniques against primary sources.

> **Note on citations:** Inline links use the exact source URLs returned by search queries (Vertex grounding redirects resolve to the named official domain, e.g., `docs.github.com`, `nodejs.org`, `probot.github.io`, `github.com`).

---

## Executive Summary & Corrections vs `README.md`

1. **GraphQL field direction:** `closingIssuesReferences` lives on **`PullRequest`**, not `Issue`. To list PRs linked to an issue, query **`Issue.closedByPullRequestsReferences`**.
2. **Non-default branch keyword refs:** Closing keywords (`fixes`/`closes`/`resolves`) only link for auto-close when targeting the **default branch**. Non-default targets and non-closing mentions require `Issue.timelineItems` (`CROSS_REFERENCED_EVENT`, `CONNECTED_EVENT`, `DISCONNECTED_EVENT`) and/or PR body/commit text parsing.
3. **`check_suite` in GitHub Actions will NOT fire for Actions CI:** GitHub Actions suppresses `check_suite`/`check_run` workflow triggers for check suites created by GitHub Actions itself (loop prevention). Actions-based deployments must use **`workflow_run` (`types: [completed]`)**; webhook-driven GitHub Apps can subscribe to `check_suite` (`completed`), with fork caveats.
4. **CI status requires more than `check-runs`:** `GET /commits/{ref}/check-runs` omits legacy/third-party commit statuses. Pair it with `GET /commits/{ref}/status` or use GraphQL `statusCheckRollup`.
5. **Search API budget is tight:** `GET /search/issues` has a separate **30 req/min** authenticated limit (1,000-result cap, `incomplete_results` on timeouts). Author merged PR counts should be deduplicated/cached.
6. **Forked PR comment permissions:** `pull_request` on public forks forces `GITHUB_TOKEN` to read-only (cannot comment). Commenting requires either a **GitHub App**, or **`pull_request_target` / `workflow_run`** with strict zero-execution of untrusted fork code.

---

## 1. GitHub GraphQL & REST Linkage APIs

### Verified Facts
- **Inverse closing-reference fields:**
  - `PullRequest.closingIssuesReferences` (`IssueConnection`) returns issues that will be closed when the PR merges; supports pagination and `excludeUserLinked` ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHyvNNIBOzWRbjKwtvZaSATTYzG9GvclxjKkbPW5n9yQ68taETElBWG2hAomBVQJQGIS7NkwRKvOex1Lux4hFiTori7M7Ulu_AVUj2pAvUWfC4B6Cheep-pZNAeCmNf3JQSW8JOFg-eYw==), [GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHV_TL3kVHAtui6v5pM97c4_PuA63wqhPq8vIzBhP0Yp3mwESZ6NeZUBxbJ4X2-yvrAsUAtZqEFsk_pG8cp8pElP7hsuA_AsQ2yy1fdW6N73oZC2qdUea9vWV4Pbrh5MN-m3GahT3nTEhQRex8rNFF7)).
  - `Issue.closedByPullRequestsReferences` (`PullRequestConnection`) is the inverse; supports `includeClosedPrs` (defaults to excluding closed PRs), `excludeUserLinked` (default `false`), and pagination ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGPafaQ2X6RXtrAS0HczIxrGA1K4r9NxnsbKsObPwA4y4cH2-fhiHBLcxP4Ou00lExQBCClXBlYj5VgubTMCBhict4mziHbJ0ggf3rG-VGjBijg_bzeaeQGe0qX07Z1EQJGS8dBGaww-cM=)).
- **Default branch requirement for closing keywords:** Linking via keywords (`close`/`closes`/`closed`, `fix`/`fixes`/`fixed`, `resolve`/`resolves`/`resolved` + `#N` or `owner/repo#N`) only triggers auto-closing when the PR targets the repository's **default branch** ([GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFOeQlgRhjwTCGbMKs44XJUbBQA7T3vm6AY7LtQ8lPVAGTN48yI4Nh4OVtUR3YcHsw-ASOPKk8o8vPiHjHrvCzr3bepMfhO0mDt7X385DoCoUrPy-_bMZYpj-3Q_06zrXBxoZRzfj1mIdOqTSJMBN0Cle3uWP3uCfzxFNvVME9ZJo1ONf9XzWBzAf74P7aLKI2Dj6n4ZPqW1jsT8ByQEKorgmdwqiJQ)).
- **Timeline events (`timelineItems`):**
  - Available on both `Issue` and `PullRequest` with `itemTypes` filtering ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQF9A1jOzQ1XqVmCu8mNSzeaCqNIkiwBB4J7HMy4fIj_dvn3GzGgobwl_gWm_A81iwGX5diB6qPkWGHJmQC2FindYKXKmVzl-Evp2mGRPaQ0k60ZttJID89vImPfa6ilzBeTiXMT-Evj_Q==)).
  - `CONNECTED_EVENT` / `DISCONNECTED_EVENT`: track manual linking/unlinking (e.g., Development sidebar) ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHv-6EBX7alxPoYNuH1LPoqTDFa7j6rEFQ0BDLyD-xuOw3Ab1M9dPmPqMpfNECeE5VrdfnisPrt3VSwVM8GGm3AI0YOiAKrH3jP0q6vpF8cTBjAZnZrctmArk6CV4OWm3lwgpuDSyhMFRE=), [GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQF9A1jOzQ1XqVmCu8mNSzeaCqNIkiwBB4J7HMy4fIj_dvn3GzGgobwl_gWm_A81iwGX5diB6qPkWGHJmQC2FindYKXKmVzl-Evp2mGRPaQ0k60ZttJID89vImPfa6ilzBeTiXMT-Evj_Q==)).
  - `CROSS_REFERENCED_EVENT` (`CrossReferencedEvent`): includes `source` (`ReferencedSubject!`), `target` (`ReferencedSubject!`), `willCloseTarget` (`Boolean!`), `isCrossRepository` (`Boolean!`), `referencedAt`, and `createdAt` ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEGdJHPLQCDmmcPlghbWhQ97xSxg0IACLRn2T0jkA45kPw15Q1xJDNnD7EeuvM3EI331xhXpIm5-GtrqVYcdU1K9Ec7pom9Em95hHEMwM8dqbL1hHfq1Ar4TsSXGDNag4UNkRsa2gCJhA==)). Private cross-repo sources may be omitted without token access ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQErnUhdl36EodKEC8SXyJ0yXabi4HLsornEjncVrmi-iYRzL49KPAGPhQDHP7bzH9382C2SeaINUq9CVcB-u1HgPDzkkHWjy4nOPjMw6NooTe4VcvELosuI8PPv1aZB0aGGrFNLSyFhmw==)).
- **PR files endpoint limits (`GET /repos/{owner}/{repo}/pulls/{pull_number}/files`):**
  - Paginated: default **30 files/page**, max **100 files/page**, hard ceiling of **3,000 files** ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHjuJXYUjPP5rHDh3rVo3EEvHFy8Wa4OdzLJZ9eVJJ4P4pt3CcjDEDC-bYyLbLTppT8RjQ8E33QUBuvwiOBNCdODUwFKIWmXIgqwqkM4nVFC_4b2glESpP3L69slOQZvjiedNa18kZe5gqaIxTg2vwirHbAn6Uv)).
  - Raw diff/patch media types (`application/vnd.github.diff`, `application/vnd.github.patch`) are **not paginated** and fail on very large diffs with `406 Unacceptable` / `too_large` ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGKwNHqxnM4No1fLOLd5I8EW8ffnH7bU82MNQHfc5iAVy2N1jvJdhmXtqPSVGGeFQ1MrlM36mfCPtWn5EsMZrmiQw_bQXqVN-q7AwzarQcrDZ5Ej9xxAuFqV_ydIpCuCD1xwg==), [GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEQ0u4iAGLHw5p5Dbta36rwSxaHL9VW7jpyOk1LwO30aWR-h-rQ0OYjTQSh2p4icBw9UMf7TsX6K8Qx2FZQaLVkvQPwSm5J_RidqP1lPe8efZ3hcW6u40TMwF6f6sQiXXDYN6JcIUhbGg==)).
- **Assumed / Needs runtime verification:**
  - *Assumption:* `patch` field omission/truncation for binary or very large individual files (widely observed; not quoted with a fixed byte/line threshold in the retrieved docs excerpt — verify exact payload behavior in tests).
  - *Assumption:* Brief asynchronous delay between PR creation/edit and `closingIssuesReferences` / `closedByPullRequestsReferences` population ([GitHub Community / Docs reference](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQECqHJHnvwAqYrFQ6Jg-TrP_nhO8c__aKFLmg1MIbtU354uuA9p4v82qA92WSdR9kFAEDCSyxoMt1q7CuYraO0AdJXWradY2l5JzZFVPiV_EeQW3A7teMz6Aq_5xs1UqaGyVbm30RPk1LfKy)).

### Open Questions
- Should `pr-matrix` include PRs targeting **non-default branches** if they match `Fixes #N` / `Closes #N` / `Resolves #N` in body text or appear in `CROSS_REFERENCED_EVENT`?
- Should manually linked PRs (`CONNECTED_EVENT`) be included (i.e., `excludeUserLinked: false`), and how should removed links (`DISCONNECTED_EVENT`) or edited PR bodies be handled?

---

## 2. GitHub CI Status APIs & `check_suite` Events

### Verified Facts
- **Check Runs (`GET /repos/{owner}/{repo}/commits/{ref}/check-runs`):**
  - Accepts SHA, `heads/BRANCH`, or `tags/TAG`; `per_page` default 30, **max 100**; capped at the **1,000 most recent check suites** per ref ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEHiUTrvV9V4QvpLmRjeTtUHgXn909P3q0qUVrNKrQGXCKlYv25hPV2tWDkpQJ7YpKOcm57f_kqDZ64VG5nmbTfQT0hRyuj1IAVPZxYThBHwqXDte3X846-cRua1TbMnBaMBNMWuBTmGy5Lvm4GyolsYER1xNau0A4O52k=)).
  - Required GitHub App permission: **`checks: read`**.
  - **Fork caveat:** Checks API only detects pushes in the repository where the check suite/run was created; pushes to branches in forked repositories typically yield an empty `pull_requests` array and `null` `head_branch` ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEHiUTrvV9V4QvpLmRjeTtUHgXn909P3q0qUVrNKrQGXCKlYv25hPV2tWDkpQJ7YpKOcm57f_kqDZ64VG5nmbTfQT0hRyuj1IAVPZxYThBHwqXDte3X846-cRua1TbMnBaMBNMWuBTmGy5Lvm4GyolsYER1xNau0A4O52k=), [GitHub Webhooks Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGhHgMC71e24u43cBD95iPTkRwPgueHluISBve0yN_o9D4uuHtHXyHjDODG30gFdHVpraxm3FIOjgaMVxDj4FD1Tjo61COjoenf3s4FFocm873SaBXMGvpKauZFUT87-hg=)).
- **Combined Commit Status (`GET /repos/{owner}/{repo}/commits/{ref}/status`):**
  - Captures legacy/external commit statuses not reported as check runs; requires GitHub App / fine-grained PAT **`statuses: read`** (classic PAT: `repo:status` or `repo`) ([GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGfDNtJ3rTWzRup_pEJQDgCiLko-35X154WkSAaA4aUhdTdAjmlbOAFgKVwlYyIseWFotMG9cIAgNeiPb0RV3wIJBGlAYHOm0Lc-rRPdHIyFLP7slGo9SahESEz_ldzMoL6xcy7g==), [GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHRHo8lm4MQBgvmFEAAAYjSiT8lZsDtp9aNMtGRv_LTK3CrV2wQTik0C9C9Qi1fT3tW6uuW1Dmxe4syV9-FNcedTtdVRF0RiQnoGRvnW5-CtPH5hGxyu4O7ak13WgDCKDF8Aq5X4jt8CcOWDXfHD1nbkVpbmqxYv9k25pV9OiZ_Ba9Ujouz-sWgTEk=)).
- **GraphQL `statusCheckRollup`:**
  - Aggregates both check runs and commit statuses on a commit/PR; requires **`checks: read`** (missing permission returns `Resource not accessible by integration`) ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFK5AlKPH6xrv6EoT20KwcUqP1HXoSKgv6HZd1W6Z_uhwL6HqTMAt1Kqg1Q6QN10Cv9uu7HDNieeQtjGWa_JVbe3mErQ-yDX-TA8c3zpixfUBHcIziJDHvmbBiGvLC-WYEd9RpZbVElqHeBayKKeV7GA9oQ0qSX), [GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEpQEI5qVbymM6Yogcyd4UnYtQVLbODj6B4NJGyL2SCr8gG6v_vNrNoyNwLVX5ggH26MTauaXOBEgUW4aiUO7FWKIpznab3ggfMQRZRPlcg8m4OaLzRnQkWg5e1Rpgn7pJt)).
- **`check_suite` (`completed`) event behavior:**
  - Repository/org webhooks generally receive `completed` for `check_suite` ([GitHub Webhooks Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHZNgaI2d5JWfMo80diLzMz5QJuk3vIAGVJqcLkfXidl42kGDOmC3NIqi-y6YAnDBGyOy9zxbWyZkp2NoYnpO49hkpxLFd_kcPKpNFXxLHyktdnoi7WWflzdfDIncI61qvyF3rMmPZ_5YskwYx01TGCXERfUms=)).
  - **GitHub Actions trigger restriction:** In Actions, `check_suite` only supports `types: [completed]`, the workflow **must exist on the default branch**, and **`check_suite` / `check_run` will NOT trigger a workflow run if created by GitHub Actions itself** (recursion prevention) ([GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQH-eRG0zWCYpHfzQTJ6Hcz90TNFsbxE8NczD56Vd0FELxg3jnkUWQEo_C_Vt6E4801WTVGZ1ev_MTgRaMXIkT0kUwAlGc9yvTXkEI8SIdiCQG-5-91AbInMj3LK3Z0VmJI7VYGwTJ9EGLVSVL7o3xu6n8CtcLduPLdmMyDlXMuOWJtw==), [GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEtX7GpFwsTMS2DcUYqY4s9ltIlg-5yyePt39YH9XiI4puGr3p_uJ17fRy5Fy6JW7loK8siwT20HLfCdtqh3iVufCGoR4xMc0sbtjrn-yTHerOBILeBA1_x_I3mk2owLHd4-oCpv1pbb_IJyLos1jQwSFqyqtw2FILz9pW0iKZJfTGJUg==)).
  - **`GITHUB_TOKEN` cascading rule:** Events created by `GITHUB_TOKEN` generally do not trigger new workflow runs ([GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHU0hY-bHnkwH9TtxNSrD71H4mGz4R9Ert-tf9AGhuhVTZgcFKAsho1_AMAMyriZtTKp6mMC2Aw043-xIMkg4u86srPGT__Z8idZNmeq9qI1L70yWSoEAV5O1zErCewYAzcR1aSBPfOBfrQLmsTv08869ZJ5bM2vnoiMcwOMZyw=)).

### Open Questions
- When `check_suite` fires in a GitHub App for a forked PR with empty `pull_requests: []`, how should the app map `head_sha` back to the open PR(s) (e.g., REST `GET /repos/{owner}/{repo}/commits/{sha}/pulls` or cached SHA-to-PR map)?
- Does `statusCheckRollup` satisfy both `checks: read` and `statuses: read` under fine-grained GitHub App tokens in all cases, or should `statuses: read` always be declared explicitly?

---

## 3. Author Merged PR Count & API Rate Limits

### Verified Facts
- **REST `GET /search/issues`:**
  - Supports `repo:{owner}/{repo} type:pr is:merged author:{login}` (also supports `advanced_search=true` and `search_type=semantic|hybrid`) ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG-gbZUC20ovtf97iJtsvpV17pKiacjasS9q9B3K6sSloCH285VN-2mNt2aPkDmJDw6wvp26aEf9q4GU3KQ546lX_Uw5Q7vBQ_TRXeGw6l054YQNimt1EBGnOfsq-gixjs=), [GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHmaR2Z6qFBVJvbBytLJp0RtohKm-axeiT8VGwE_kmeMc9VGA87F8hc5NvW65IEMwtnfpHd1jfGZiamb4K_88lKiqvMhxD7VUOagw7NSTehFFfTixLBg5qJtbM3N7wj8Q==)).
  - **Primary rate limit:** **30 req/min** authenticated (10 req/min unauthenticated) — separate from the core 5,000 req/hr quota ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEMxNOptDNrPGS0t0bWZUjdoQVBFFBDWgde9LKNdS1FLXncySzbMkLMjjaKPeo4LrF4zRTvMlJwyCf3tlp4FykPJ5xVjK5tl8IcF2PrCWlyZ-vxeSCxO1IIyziEOGmZV4=)).
  - **Hard cap & timeouts:** Max **1,000 accessible results** per query; queries exceeding GitHub's internal timeout return partial results with `incomplete_results: true` ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEMxNOptDNrPGS0t0bWZUjdoQVBFFBDWgde9LKNdS1FLXncySzbMkLMjjaKPeo4LrF4zRTvMlJwyCf3tlp4FykPJ5xVjK5tl8IcF2PrCWlyZ-vxeSCxO1IIyziEOGmZV4=), [GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHtj9d9ktFb_uFj2elVOY-vE-yzrMmeAqDzP_Kn0DqhS7oGp1cFKWloKwrXhg8OkKBgUedl0i4jA77KqNUf8MZ557Bt79Sxy0TS5rjZ9ZYwu3WD4vt7NYkDuI1oELo9Y9IhWdhWIA==)).
- **Secondary rate limits (REST & GraphQL):**
  - Max **100 concurrent requests** shared across REST and GraphQL ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEtoxIO0l6ibyAAYWuVwuNkxZ-CZaW0kf_tQcZB-lSmryGlxzpcjCH1ep0_8NGEQ_Mlkd6nKvlSzm_eCsbbH_CcK-V_san4VPSsy9xE0FRoAzz1L70isbMY6sA3ehpt6S5huA3XRACQpzCbC4YSycEs7nk51CyDWvg=), [GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG-LAR4AeUkzZJmqQ7qy47iJYLc-fX3CremkTxZbPZjaqDZ3u5cDIprUvEAEheYFI2J2hbrMdAReEt0ii5tI-ZNBRTpOV0xnCknyJZt6JLo3g7BrYriJI8Kvt7wv4XycuKo8OB6BOlBQJ1j_AAVmrbjNwABc1dezRVteQ1Kt_ongqktog3ajLpivb9ia8Gu-FG7)).
  - **900 points/min** REST; **2,000 points/min** GraphQL; **90s CPU per 60s real time** (max 60s GraphQL). Honor `Retry-After` on `403`/`429`.
- **GraphQL rate limit:** **5,000 points/hour** primary (unauthenticated GraphQL disallowed) ([GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGy6LzfDwxskAijyAlKMeKAgE-VFIaqM2FvM4s5scI180bUQvaVkfqEJOZIXXupABEEMy--Xh7FZpQwPB1JDNBj7VK3H7e0OAXL0djYfbzrJlXb5IyEPiCzfMiV6AjdygjOwCBmiM1eWuohUUzw8P0q3PLy6Zqw5IHX3z56cJ_DENi9Zm6b--h3UPIWYo4F5tTh), [GitHub GraphQL Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGeq9FiW5cDCozrVvVIr-rudf_kDt6zZ6MLfmOJZ6_ftqB-bGKH3iBSoz7bvUSPQeCR9BGzGzBXhat0YU1LfO8U0l5n38uvo0v4WmFk3oyCiIGfr-jRC5QAmQKGOLlupXWDSn7FnR31-4w=)).
- **Special accounts:**
  - Deleted accounts are attributed to **`ghost`** (`author:ghost`), which aggregates *all* deleted users — displaying a merged PR count for `ghost` would be misleading ([GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEkKA5aDOG_1OQ51rCcEbqg_su9eJeLlpne0_UoHyotU3pfUIQ3q__8MZeNMWKL9FvuPBO0gvbAKrxY9YNgwTCHoemA5oQbimtwzUMi3qehIiuKmb5zwPABLtJ18hmr-VII0dQcSG8ewh-G), [GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHrIIK0b9E7V7bpiuMlGUnJ2RUon2NJePmshkzFk3h7lS-mooPksesKfAVzOD-MPA1YE9ms81U_ZRb3JC96UmUxyhTfMDXF-RWyAG1RnfC3VU6s_cXHqSc2zkMNryqn2Xo_gX4l04QgYRPPeIrE8Umtjk7L4oE=)).
  - Bot/App accounts typically appear with `[bot]` suffix (e.g., `dependabot[bot]`).

### Assumptions & Open Questions
- *Assumption:* GraphQL `search(type: ISSUE, query: ...)` uses `issueCount` cheaply in a single batched query (multiple aliased fields), avoiding the separate 30 req/min REST search quota — **verify** whether GraphQL `search` aliases stay under secondary CPU/point limits and match REST `total_count` for `author:login[bot]`.
- How should `ghost` and `[bot]` authors be displayed (e.g., `n/a` for `ghost`, exact count or `bot` badge without labeling human authors as bots)?
- Should counts above 1,000 (or `incomplete_results: true`) be rendered as `>1000` / `≥N`?

---

## 4. Cross-Fork Compare Links & Issue Comment Limits

### Verified Facts
- **Cross-fork compare URL syntax:**
  - Base vs fork branch: `https://github.com/OWNER/REPO/compare/BASE...FORK_OWNER:BRANCH` ([GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFQKaT1TDD4d7bcXYpu6YvjNalmyTqNSAslohHIFpoed8X94XNQajsSI2SjI7rXgRWV8_kWXg_ZRyVDc8nbuOsVPYY8QQIXC_AY5CJPJUt0pI3Wv8wvKS0QLkoitxDXcUG61-UnjdHg8syKbvDrez4MwAwsvJ1vIPn0PgzxEZ-3FXvbqBRMXmw=)).
  - Two different forks (or commit SHAs) in the same repository network: `https://github.com/OWNER/REPO/compare/USER1:BRANCH1...USER2:BRANCH2` or `.../compare/f75c570...USER2:3391dcc` ([GitHub REST Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFHb_D_ipGggi-uHZpRAqzWRE8U9wMq4jwSzbumr4W9z9cLC2sfTfLDK6Z2Zo5UheT2lZRj_isfNyd9W8zkj5-Ea96m0jRxA8gV37OXNX7eovrd2eKPzn1VReRu4FvUZEQ40g==), [GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGUjMs9ifZQPVWshdeV777NRyJ4xa05lf66-jnuMZabSlY8QpB-DfsPc8GS_lD3o_0j1A_j3qLoDPhQnVaJ2W5vuPpOqjTwmM7a3vpXUsssWupeNm-GEf2kwPTvKH1q60pHK778kTM1u0PirlvpP3V_dYvidFb-PAiClgW-gkDIN5Ip_YJmyjQ=)).
  - Three dots (`...`) compares changes from the common ancestor (merge-base, matching PR view); two dots (`..`) compares branch tips directly ([GitHub Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEJi-S_kJQR_pM0UfnOiq8MG7FXGnjFMZG_iHNKpVAzD4VI_Kl7V0vgVTgkT-IWsk8d4FKJ36TFGf9rTA_atA5N1K9VCXhZlyE3S6xa05ChZGglISiC7BG2VcgJsfEiwhXubl98F37dhwlqt7mfJgUPdQ==)).
  - REST `GET /repos/{owner}/{repo}/compare/{basehead}` follows the same `USERNAME:BASE...USERNAME:HEAD` rule (requires `contents: read` for private repos).
- **Issue comment body limit:**
  - Hard limit of **65,536 characters**; exceeding it returns `422 Unprocessable Entity` (`body is too long (maximum is 65536 characters)`) ([GitHub REST/Community Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHd6bUxACJ-G34SU3vEhlvEypouuRB4VQrIBZgMrzD9efKHAuUQSJqBt8EDBM1lejFfe2NPK8_nL2zYAbFVTdrKwawhNUTW2lpABr4Tywt_s_CpVCRSdS2UAeQW4k36f1HtYaVp7L_Bu3o=), [GitHub Issues](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEydKZswYnaFPVCU0Iz1gFLJn3aPY9W6t94Q63WURA4HUkF5JoaJRGewxkfVjr26jZV-lHQBIc7tmuamGIvVEBWonfYQtISuJ0RzeQaGFmSjyVO_hUOQ7QrB2H2lKJyvRgXZ1HH)).
  - Hidden HTML comments (`<!-- ... -->`) are included in the 65,536-character budget.

### Assumptions & Open Questions
- *Assumption:* Using commit SHAs (`head.sha`) vs branch names in compare URLs: SHAs are immutable even after force-push/branch deletion (as long as the commit remains reachable in GitHub's network), whereas branch names track the latest tip. Decide which to prefer (and check deleted-fork behavior).
- *Assumption:* When an issue attracts very many PRs (e.g., 50+), the summary comment must truncate/collapse lower-ranked rows to stay under 65,536 characters.

---

## 5. Delivery/Runtime & Forked-PR Security Model

### Verified Facts: GitHub Actions vs GitHub App
- **GitHub Actions triggers & security boundaries:**
  - `pull_request` (public forks): `GITHUB_TOKEN` is forced **read-only** and secrets are omitted ([GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGCqzMfVcmwqyIUCi1oBibjTqdde-PID9aE1G_FJ04MDFdH7ZlgOImVDULZm_bJh8DwfVopmRvlRZ4ih6hbw3Awf-y9t-ZDDlhVAceWKDYYnQVLbrvN-JSOh6OoTWkGr4jsQNUIx9CjBEzW_IG1s5cuuY31PCvXB-jTccWllEmPZHZjAtWqDdbrvQe5VTQPp4iMx8XmS2OP)). Cannot post/patch issue comments directly.
  - `pull_request_target`: runs in the **base repository** context with write token/secrets. Safe only if the workflow **never** checks out or executes untrusted PR head code ([GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGk-008D3dDOAFs8JSFEshpNsdGMF5ooP5gZafCg43UZvGlgjeIkaWdX6HaNcA-GVBw6es3U7X65lIzeEgIeR6iVKV00D9pCeSLVySBmGENiWmzewjDE3HkP9GGK2c5nW5zhmSOZNCmcFx2UXGUamwNzi6HlVBn8JvOxd09hCaky5kbTh9v4o2uxRnOSgk=)).
  - `workflow_run` (`types: [completed]`): runs in base repo context on default branch; official pattern for reacting to forked-PR CI completion. Must treat upstream artifacts/data as **untrusted** ([GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHTf1AhhVXpI2FO5-8Yz2x2vvGLndjljBcxQb-lQ2-giO6ym5z090PmfyB9EqqGQDAbzkkPSYRBTzjmW6t0MyDUhw8QqctylDbdEtObPaCb1npPPnL2PvXS99W7BUMyCN65EpHK_kYTGHHlWseg62GAIQGPV75rBe65qsqfEKj9rmfVVl_WfWmKOCLUv7Un)).
  - **Minimum `GITHUB_TOKEN` permissions:** Setting `permissions:` sets all omitted scopes to `none` ([GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGCqzMfVcmwqyIUCi1oBibjTqdde-PID9aE1G_FJ04MDFdH7ZlgOImVDULZm_bJh8DwfVopmRvlRZ4ih6hbw3Awf-y9t-ZDDlhVAceWKDYYnQVLbrvN-JSOh6OoTWkGr4jsQNUIx9CjBEzW_IG1s5cuuY31PCvXB-jTccWllEmPZHZjAtWqDdbrvQe5VTQPp4iMx8XmS2OP)):
    ```yaml
    permissions:
      issues: write
      pull-requests: read
      checks: read
      statuses: read
      contents: read # only if actions/checkout is used
    ```
  - Note: No `actions/checkout` of PR code; if using a reusable action, run trusted base-branch code only. Also sanitize untrusted PR fields (title, branch names, author login) before injecting into Markdown/HTML comments or workflow shell commands (avoid direct `${{ ... }}` expression interpolation in `run:`).
- **GitHub App (webhook-driven):**
  - Rate limits scale per installation; supports `check_suite` (`completed`) directly without the Actions recursion block; requires webhook hosting, signature verification, `APP_ID`, `WEBHOOK_SECRET`, and private key management.
  - **Probot** (official GitHub App framework, Node.js): [probot.github.io/docs](https://probot.github.io/docs/). Official AWS Lambda adapter exists ([`probot/adapter-aws-lambda-serverless`](https://github.com/probot/adapter-aws-lambda-serverless)); **no** official Cloudflare Workers adapter — use `@octokit/webhooks` + `octokit` directly on edge runtimes ([`octokit/webhooks.js`](https://github.com/octokit/webhooks.js), [GitHub Discussion](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFmW40SNBbUcaVNy1Xv72xRH4A1hUjsqELTVWLR657vrFERoUmTjuzqDzkZQ4x6SfmvpmsEagIRlcTrCYeJFbVXjg_N9SwUrUbBD6A47bqaR4dQtW3HAQJMrrF5QhHALpEqEzpI_osI04jglfNnO1bqw==)).

### Verified Facts: Runtime & SDK Options
| Option | Official SDK Status | API Coverage | Notes |
|---|---|---|---|
| **TypeScript / Node.js** | **Official** (`octokit`, `@octokit/rest`, `@octokit/graphql`) | REST + GraphQL (generated from GitHub schemas) | Active LTS is **Node.js 26 (*Lithium*)** (EOL Apr 2029); GitHub Actions JS actions target **`node24`** (`runs.using: 'node24'`, Node 20 retired) ([Node.js](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFYhBySlEDN_YvbaXZQ_lzmLK8l8AhHdH-wwaUGXRrkRtu2x7l3MU9kLlyKZ879x3GZD5_pV7gDpq2ChE1iKzPiZH6iFhw1QY9Psf_hOzByQAKgfBcV5DNiZffKJ4bTwu4nAo4=), [GitHub Actions Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEbNz8EmpTcXtPpxFuGv5a_CCxpNTIQaSRMGBVmUV7C8YctVZ6NCkCQeqgkgPjKGtJ0gFAqPDlKbTwb0uEIHBIWpg0RMsOBYfT-MC6KNAAHDzEp1ebiQa2w2kkpUxhevbmfjrQA8prPoZmoknwq5KkGlotBJMtjAgUsQSYWIg5c3v6ScRqv6stt)). Built-in `node:test` is **Stability `2 - Stable`** since Node 20 ([Node.js Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFgHB8TKWDs4fx-ImGTyExGOd4NNi-lNtWlzayhJ1dJKMzZ6WWOJHkMuAeUMTpXA6KA50x0jvGf2IWNn7iw9wJ-ZBUv7KKGgZVKReOSKA8MJca3XuOU)). |
| **Python** | Third-party (`PyGithub`) | REST-centric | No official GitHub-maintained Python Octokit SDK ([GitHub Blog/Docs](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQER7Y_o0mzMFdN2icp1KW3DYXbOi_pDpbXmOOuHSLpgRjogN7fuQgB8W0Jkzmzg50sUXjvMEmcYxNprUHxZ4FfdFEmwrzwFHrF-wk_lI9N1VMfpKIOcoHfx-Rd0v3GwaTYgEamOGSF4rw8RK0Bo7ssaLWbPy2k0aaGKvdLCnUuUF_WP2g==)). |
| **Go** | Third-party (`google/go-github`) | REST-centric | Strong community standard, explicit structs/pagination; requires separate GraphQL client ([GitHub](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGPh6HnkwQ1UUiK5zrfA_P8MrSk1RqXUOgIDaiVLSpqtE-WXW5avmrrbgN5kKcfQUq5ibroOuf1qhchmQgbYMqlOjvFU4UVJGrFFVCU6Sdk9S3NP1jVbf-875Fo)). |

### Open Questions
- **Primary delivery model:** GitHub Action (`pull_request_target` + `workflow_run` + optional `issue_comment`), hosted GitHub App (webhook-driven), or core library with thin Action + App adapters?
- **Stack choice:** Confirm TypeScript/Node.js (`node24` for Action compatibility, `octokit`, `node:test`) vs Go/Python.
- **Concurrency:** How should simultaneous `pull_request` / `workflow_run` events for the same issue avoid duplicate summary comments (e.g., GitHub Actions `concurrency` group vs idempotent marker lookup + PATCH)?

---

## 6. Deterministic Diff Similarity

### Verified Foundations
- **Primary reference:** Andrei Z. Broder (1997), *"On the resemblance and containment of documents"* (SEQUENCES '97) defines:
  - **Jaccard similarity (resemblance):** $r(A, B) = \frac{|A \cap B|}{|A \cup B|}$ over token/shingle sets ([Broder 1997 / paperswelove.org](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFAI1zKJtD1_Rz9zDANVBMP6vGDc8--dS7Oz1HDOokX5uJioftI0Cg47R9elhGtNVVO2L5qNNJpZhKzpHmfSmsZhrpnYTAycLzeoIWXuV6tH-NT8GVZ7n9xLn_BaEoTwYzLz6mc7eH-TG9f8WgUDcJHPw4qwWTibqGgbYmrE8Cf93N1cvkCdJOhYRy12IPgQ==)).
  - **Containment:** $c(A, B) = \frac{|A \cap B|}{|A|}$ (detects when a smaller PR's changes are largely a subset of a larger PR).
  - **MinHash:** Probabilistic approximation of Jaccard for very large document collections.
- **Sørensen–Dice & Cosine:**
  - Sørensen–Dice ($\frac{2|A \cap B|}{|A| + |B|}$) is monotonic with Jaccard ([NIH/PMC](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFStqTIO_qO9ibKHKgVST07s4u6YKWJAwlII8NPXCTZEcgMNs1r6nKqwP32ollHEptKHlrGF5d_kSWbJStcJuYEO2Iut-Rr48XDCE-fBtUaBbzZqbusHIzdPmzvQ-iA9GakgPB4Xczl)).
  - Cosine similarity accounts for token frequencies (useful when comparing repeated line/hunk tokens rather than unique set presence).

### Practical Caveats & Scaling
- **No need for MinHash at MVP scale:** For $k = 5\text{–}20$ competing PRs per issue, pairwise comparisons are $\binom{k}{2} = 10\text{–}190$ pairs — exact set/token Jaccard or containment runs in milliseconds without approximation variance.
- **Noise sources to handle deterministically:**
  - Whitespace/formatting churn and diff context/hunk headers (`@@ ... @@`, `index ...`).
  - Lockfiles and generated files (e.g., `package-lock.json`, `pnpm-lock.yaml`, snapshots) that inflate both diff size and false similarity across PRs touching dependencies.
  - Missing/truncated `patch` fields (binary files or large files): fall back to file-path Jaccard and mark patch similarity as partial/unavailable rather than `0%`.

### Open Questions
- Similarity formula & display: file-path Jaccard only, normalized added/removed-line token Jaccard, or weighted composite? Show max similarity (`nearest: #PR (82%)`) or full matrix?
- Ignore list: default built-in lockfile/generated-file exclusions vs configurable repo pattern list?
