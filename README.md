# fuelrod-release-action

IITA Internal Use

Composite GitHub Action that reads or bumps an app build number on Fuelrod, so workflows need no `curl`.

```yaml
- id: build
  uses: OWNER/fuelrod-release-action@v1
  with:
    base-url: ${{ vars.FUELROD_URL }}
    app: android
    operation: increment
    api-key: ${{ secrets.FUELROD_CI_KEY }}   # needs the ci-release ability
- run: echo "Building #${{ steps.build.outputs.build-number }}"
```

`operation: get` needs no key. Both operations output `build-number` and `min-build`.
