# Addressables and S3

The build bundles all asset groups by default. The [group configuration](../src/addressableGroups.ts) defines which assets belong to each group. Use the same asset ID with `manager.acquire(id)`, for example `Default/Special/extra_crate`.

To choose how the groups are loaded, run `bun run dev`, open the loopback URL printed by Vite, and expand **Addressables**. Check **Use remote** next to the groups you want to load remotely, enter their browser-accessible catalog base URL, then click **Save and reload**. Groups you leave unchecked are bundled with the game. With every group unchecked, the game runs entirely from bundled assets.

The editor saves its selection in the workspace's `.addressables.local.json`. Both build profiles use this selection and request the catalogs under their own `ktx2-flac/` or `png-mp3/` directory. Publish or serve the selected catalogs and files before switching the game to remote loading. For automated builds, `VITE_ADDRESSABLES_URL` and `VITE_ADDRESSABLES_GROUPS` take precedence over the editor and can be set independently by Vite mode.

The panel in the demo and the production build shows each group's source, loading status, number of unique files loaded during the session, and their combined file size in KiB. The time beside **Loaded** or **Last loaded** is measured from page navigation. A shared atlas counts as one file at its stored size. For older catalogs, the panel uses file sizes exposed by the browser and marks incomplete totals. Remote groups link to their catalogs and show when a catalog is unavailable. The configuration editor is available on localhost in development.

| Group | Contents |
| --- | --- |
| `core` | Starting platform, player character, and coin box |
| `decor` | Dirt, stone, and crate |
| `colors` | Three additional platform colors |
| `sounds` | The `assets/sounds/` directory |
| `extras` | All remaining assets |

## Example with remote decorations and sounds

1. Build the groups and review the list of objects. Replace `my-bucket/brick/v1` with your bucket and prefix.

   ```sh
   bun run addressables:build decor sounds
   bun run addressables:upload decor sounds --to s3://my-bucket/brick/v1 --dry-run
   ```

   Find the files in `.build/addressables/ktx2-flac/<group>/`. The `--dry-run` flag builds the bundles without connecting to AWS. Use `--all` to select every group. For the other version of the game, add `--mode png-mp3` to the build and upload commands.

2. Publish the groups. The script rebuilds them from the current source files. The AWS SDK uses your configured profile and region. Set `AWS_ENDPOINT_URL_S3` for an S3-compatible service. Supply access credentials only to the upload process and keep them out of `VITE_*` variables.

   ```sh
   AWS_PROFILE=game AWS_REGION=eu-central-1 bun run addressables:upload decor sounds --to s3://my-bucket/brick/v1
   ```

3. In `.env.local`, set a browser-accessible HTTP(S) URL for the same prefix on your CDN or S3. For a different origin, configure CORS to allow the game's origin to read the catalogs and asset files. Manage access permissions and CORS separately from the upload command.

   ```dotenv
   VITE_ADDRESSABLES_URL=https://cdn.example.com/brick/v1
   VITE_ADDRESSABLES_GROUPS=decor,sounds
   ```

   Run `bun run build` or restart `bun run dev`. In this example, the game requests `https://cdn.example.com/brick/v1/ktx2-flac/decor/catalog.json` and the corresponding sound catalog. Those groups are excluded from `dist`. Setting just the URL loads all groups remotely. With both variables unset, the build uses the editor's saved selection or bundles everything if there is no saved selection.

4. After replacing the crate, publish just the `decor` group.

   ```sh
   AWS_PROFILE=game AWS_REGION=eu-central-1 bun run addressables:upload decor --to s3://my-bucket/brick/v1
   ```

   The game checks all configured catalogs during startup. A catalog is required if its group contains an asset marked as required by the loading plan. With the default plan, this covers the starting platform, player character, coin box, and sounds. If an optional catalog fails to load, the game continues without that group. [Loading plan configuration](asset-loading.md#configure-the-loading-plan)

## Custom groups and individual files

The first matching rule in [src/addressableGroups.ts](../src/addressableGroups.ts) wins. Use an asset ID without an extension or a directory path ending in `/`. To publish the jump sound independently, add `jump: ['sounds/jump'],` before the `sounds` rule, add `jump` to the list of remote groups, and run `bun run addressables:upload jump --to s3://my-bucket/brick/v1`. When moving files between groups, update both groups and rebuild the game. Use a new prefix for incompatible changes so that older clients can keep working. A new file format or decoder profile may also require a game rebuild.

Each group has its own atlases and `catalog.json`. The script names asset files by their content hashes and sets a one-year cache lifetime. It uploads assets with `If-None-Match: *`, skips existing objects on a 412 response, and uploads the catalog last with `Cache-Control: no-cache`. If an asset upload fails, the previous catalog remains available. Older assets remain available to open tabs. Configure your CDN to revalidate the catalog.

## Playing a Studio archive

Open **Addressables → Open .pixibundle and restart** to use a local Studio bundle, or launch the game with a same-origin URL such as `?bundle=Level1.pixibundle`. Use HTTPS or localhost. The game accepts `.pixibundle` files that match its asset mode. It shows the bundle size and checks the catalog and object hashes before registering assets. Both the download and the decoded data have a 256 MiB limit.

The archive takes precedence by asset ID. Groups fully covered by the archive skip remote catalog requests. **Mixed** groups use the normal source for remaining assets. Use **Restart without bundle** to clear the selection. If startup fails, choose **Start without bundle**.
