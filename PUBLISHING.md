# Release checklist

1. Check the repository owner, npm account, version, tag and clean working tree. Use two-factor authentication. Never commit credentials.
2. Run `npm run check` and check the OS matrix on GitHub. See [validation](evidence/README.md) for optional tests.
3. Run `npm pack --json`. Inspect the nine files and record the integrity value.
4. Rehearse with `npm publish ./aftertree-1.2.0-rc.1.tgz --access public --tag next --dry-run`. Only a maintainer releasing an approved artifact should repeat the command without the dry-run flag.
5. Compare `npm view aftertree@1.2.0-rc.1 dist.integrity` to the reviewed archive. Verify `npm dist-tag ls aftertree` and run `npx aftertree@next --demo jest ts-jest` from a clean directory.
6. Attach the verified archive and offline explorer to the corresponding GitHub prerelease. For a stable release, set a new stable version, remove the preview tag default, update the registry test and repeat the review before using latest.
