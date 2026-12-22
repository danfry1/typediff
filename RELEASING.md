# Releasing typediff

One tag releases both halves of the project: the npm package, and the GitHub
Action that runs from the committed `action/dist-action/`. The package is
published from CI through npm trusted publishing. No npm token exists, and
nothing is installable until a maintainer approves it with 2FA.

## The first version

npm can only trust a workflow for a package that already exists, so the first
version is published by hand, once, with 2FA:

```sh
bun install --frozen-lockfile
bun run build
cd packages/typediff
npm publish --access public
```

After that, in the package's settings on npmjs.com:

- Add a trusted publisher: repository `danfry1/typediff`, workflow
  `release.yml`, environment `npm`, with only `npm stage publish` allowed.
- Set publishing access to "Require two-factor authentication and disallow
  tokens".

Do not push a tag for that version: the workflow would try to publish it again.
The action's first tag comes with the next version.

## Every later version

1. Bump `version` in `packages/typediff/package.json` and add the changes to
   `packages/typediff/CHANGELOG.md`.
2. Run `bun run build` and commit `action/dist-action/`. CI fails if a fresh
   build differs from the committed one.
3. Merge to `main` with CI passing, then tag that commit:

   ```sh
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

4. `release.yml` checks the tag, runs the checks, stages the package under the
   `next` dist-tag and creates the GitHub release.
5. Inspect and approve the staged version:

   ```sh
   npm stage list typediff
   npm stage download <id>
   npm stage approve <id>
   ```

6. Once it has soaked, promote it:

   ```sh
   npm dist-tag add typediff@X.Y.Z latest
   ```

An update to a dependency the action bundles is a release too: users of the
action only get it through a new bundle.

## Move the major tag

Workflows use `danfry1/typediff@v0`. Point it at the release:

```sh
git tag -f v0 vX.Y.Z
git push -f origin v0
```

`v0` is a pointer by design, so the tag ruleset leaves it out. Never create a
GitHub release for `v0`: an immutable release would lock the tag.

Releases are immutable: once published, the tag cannot move or be reused. Fix a
bad release with a new patch version.
