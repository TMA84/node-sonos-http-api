# API Reference

All endpoints use GET requests. Try them in the API console at `http://<your-ip>:5005/docs/`: pick a room, run a command and copy its address.

## Global Actions

| Endpoint | Description |
|----------|-------------|
| `/zones` | List all zones and players |
| `/favorites` | List Sonos favorites |
| `/playlists` | List Sonos playlists |
| `/services/all` | List available music services |
| `/pauseall` | Pause all players |
| `/resumeall` | Resume all players |
| `/reindex` | Reindex music library |
| `/lockvolumes` | Lock all volumes at current level |
| `/unlockvolumes` | Unlock volumes |
| `/preset/{name}` | Apply a named preset |
| `/sayall/{text}` | TTS on all rooms |
| `/sayall/{text}/{language}` | TTS on all rooms with language |
| `/clipall/{file}` | Play a file from the clips folder on all rooms |
| `/health` | Health check endpoint |

## Player Actions

Pattern: `/{room}/{action}` or `/{room}/{action}/{value}`

### Playback

| Action | Parameter | Example |
|--------|-----------|---------|
| `play` | — | `/Office/play` |
| `pause` | — | `/Office/pause` |
| `playpause` | — | `/Office/playpause` |
| `next` | — | `/Office/next` |
| `previous` | — | `/Office/previous` |
| `seek` | seconds | `/Office/seek/120` |
| `repeat` | all / one / none | `/Office/repeat/all` |
| `shuffle` | on / off | `/Office/shuffle/on` |
| `crossfade` | on / off | `/Office/crossfade/on` |
| `sleep` | seconds / off | `/Office/sleep/1800` |

### Volume

| Action | Parameter | Example |
|--------|-----------|---------|
| `volume` | 0-100 or +/- | `/Office/volume/30`, `/Office/volume/+5` |
| `groupVolume` | 0-100 or +/- | `/Office/groupVolume/25` |
| `mute` | — | `/Office/mute` |
| `unmute` | — | `/Office/unmute` |
| `bass` | -10 to 10 | `/Office/bass/5` |
| `treble` | -10 to 10 | `/Office/treble/-2` |
| `nightmode` | on / off | `/Office/nightmode/on` |
| `speechenhancement` | on / off | `/Office/speechenhancement/on` |

### Queue & Favorites

| Action | Parameter | Example |
|--------|-----------|---------|
| `state` | — | `/Office/state` |
| `queue` | — | `/Office/queue` |
| `clearqueue` | — | `/Office/clearqueue` |
| `favorite` | name | `/Office/favorite/My%20Playlist` |
| `playlist` | name | `/Office/playlist/Chill` |

### TTS & Clips

| Action | Parameter | Example |
|--------|-----------|---------|
| `say` | text[/language[/volume]] | `/Office/say/Hello/en/50` |
| `clip` | file[/volume] | `/Office/clip/doorbell.mp3/60` |

### Music Services

| Action | Parameter | Example |
|--------|-----------|---------|
| `spotify` | now/next/queue + URI | `/Office/spotify/now/spotify:track:xxx` |
| `applemusic` | now/next/queue + type:ID | `/Office/applemusic/now/song:355363490` |
| `amazonmusic` | now/next/queue + type:ID | `/Office/amazonmusic/now/song:B009C7ZG38` |
| `tunein` | play/set + station ID | `/Office/tunein/play/8007` |
| `bbcsounds` | play/set + station code | `/Office/bbcsounds/play/bbc_radio_fourfm` |
| `linein` | [source room] | `/Office/linein` |

### Grouping

| Action | Parameter | Example |
|--------|-----------|---------|
| `join` | room to join | `/Kitchen/join/Office` |
| `add` | room to add | `/Office/add/Kitchen` |
| `ungroup` | — | `/Kitchen/ungroup` |

## Response Format

Success:
```json
{"status": "success"}
```

Error:
```json
{"status": "error", "error": "Player \"Unknown\" not found"}
```

Zone data (`/zones`):
```json
[
  {
    "uuid": "RINCON_xxx",
    "coordinator": {
      "uuid": "RINCON_xxx",
      "roomName": "Living Room",
      "state": {
        "volume": 25,
        "mute": false,
        "playbackState": "PLAYING",
        "currentTrack": {
          "title": "Song Title",
          "artist": "Artist",
          "album": "Album"
        }
      }
    },
    "members": [...]
  }
]
```
