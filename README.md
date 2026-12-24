# Reelwave

A responsive, browser-based prototype for openly licensed films and official SoundCloud embeds.

Website: [Reelwave](https://well-being24x7.blogspot.com/2026/12/reelwave.html)

## Run locally

From this directory, start a static web server:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`.

## Configure media

Edit `config.js`:

- `jwPlayerLibraryId`: your licensed JW Player library ID. When empty, the app uses the browser's native video player.
- `soundcloudTrackUrl`: a public SoundCloud track or playlist URL whose creator permits embedding. The app uses SoundCloud's official widget.

The film catalog contains openly licensed Blender open-movie titles and links to their project pages and license details. Playback requires access to the configured remote media hosts.

## Project files

- `index.html` — page structure and accessible player dialogs
- `styles.css` — responsive layouts and device input styling
- `app.js` — catalog, player setup, SoundCloud embed, navigation, and search
- `config.js` — JW Player and SoundCloud configuration
