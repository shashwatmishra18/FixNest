# Contributing to FixNest

Start with [the browser walkthrough](https://shashwatmishra18.github.io/FixNest/). It uses fictional data and works without a login. The local application is a separate test. Please say which one you tried.

## Feedback

- For setup and usability notes, [reply in the first-run thread](https://github.com/shashwatmishra18/FixNest/issues/1). Include your OS or browser, the version if known and what you were trying to do.
- For a reproducible defect, search existing issues before opening one. Describe the smallest steps, expected result and actual result. Use only synthetic examples. Remove personal data, secrets, local paths and private attachments.
- Report potential security problems privately to the maintainer using the contact on [the GitHub profile](https://github.com/shashwatmishra18). Keep sensitive technical details off public issues.

## Development

1. Fork the repository. Create a focused branch from the current main branch.
2. Follow the [local setup](README.md#local-setup). Use a separate local PostgreSQL instance and a fresh secret. Never connect a demo or test to someone else’s data.
3. Add a regression test or a reproducible documentation example. Keep the pull request focused on one problem.
4. From the repository root, run `npm run typecheck`, `npm run lint`, `npm test`, `npm run prisma:seed:check` and `npm run build`. The GitHub verification workflow provisions a disposable PostgreSQL service for integration tests.
5. In your PR, describe the user-visible change, what you ran and any limits. If the UI changed, include a narrow-screen check. Link a related issue if one exists.

## Project boundaries

Preserve tenant, manager and technician boundaries. Check the effect of a change across all relevant roles. Keep uploads private and never commit generated files, production data or local environment settings.

The [browser walkthrough source](preview/index.html) is self-contained. Open it directly to test changes. The published copy lives on the `gh-pages` branch. Review the walkthrough separately from the full application.
