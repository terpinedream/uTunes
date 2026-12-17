# Overview

---

This is designed to be a light-weight, cross-compatible open-source alternative to iTunes, designed to work with iPods or mp3 players running Rockbox.

## Features

---

- Detect iPod from mount point when it is plugged into PC
- Easily manage and view songs saved in the `Music/` directory
- Detect and bulk rename song files that are prefixed with the artist/album name (e.g. `Nirvana - Smells Like Teen Spirit.flac` -> `Smells Like Teen Spirit.flac`)
- Easier playlist management (program should show a side-by-side view of the `Music/` directory and the active playlist. Click a checkbox next to songs from the `Music/` directory to add them to a playlist. Files should 'stage' and only be copied over when the playlist is saved)
- Detect albums with broken metadata/album art that would not work with rockbox (these can be flagged with the appropriate error message)
- File management (moving files, deleting, adding, etc.) should all be 'staged' and triggered as a bulk job when the user saves to cut down incremental wait times when performing file management tasks

- open to suggestions for more features that would align with this core idea
