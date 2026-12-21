# Releasing LiteBooks

Installs update themselves to the latest published GitHub release, so publishing a
release is what ships a change to users. Merging to `main` alone does not: it publishes
`main` and `sha-...` images for testing, but no install is offered them.

## Versions

LiteBooks uses [semantic versioning](https://semver.org): `MAJOR.MINOR.PATCH`.

- **Patch** (0.3.1): fixes only.
- **Minor** (0.4.0): new features, or anything with a database migration.
- **Major** (1.0.0): a change that needs manual steps from people running LiteBooks, such as an edit to `.env` or `compose.yaml`.

The version lives in two places, which must match the tag:

- `LITEBOOKS_VERSION` in `litebooks/settings.py`
- `version` in `package.json` (and `package-lock.json`)

## Cutting a release

1. Open a PR that bumps the version in both places, and merge it once checks pass.
2. Tag the merge commit on `main` and push the tag:

   ```bash
   git switch main && git pull --ff-only
   git tag -a v0.4.0 -m "LiteBooks 0.4.0"
   git push origin v0.4.0
   ```

3. The [Release workflow](../.github/workflows/release.yml) then:
   - runs the tests,
   - refuses a tag that doesn't match the version in the code,
   - publishes the `litebooks` and `litebooks-updater` images tagged `0.4.0`, `0.4`, `latest`, and `sha-<commit>`,
   - publishes the GitHub release with notes generated from the PRs merged since the last release.

   Installs are offered the update after their next daily check, or when someone presses **Check for updates**.

4. Optionally, edit the release on GitHub to add a short summary or upgrade notes above the generated list.

## Pre-releases

A tag with a suffix, such as `v0.4.0-rc.1`, publishes its images and a GitHub
pre-release, but is not tagged `latest` and is never offered to installs. Test it by
setting `LITEBOOKS_TAG=0.4.0-rc.1` on a test install. The version in the code must match
the tag here too.

## If a release goes wrong

Never delete or move a published tag: installs may already be running it. Fix forward
with a patch release. If the problem is serious, mark the release as a pre-release on
GitHub so that installs stop being offered it, then publish the fix.
