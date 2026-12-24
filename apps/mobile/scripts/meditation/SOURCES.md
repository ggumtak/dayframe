# Meditation sounds

The two bells are made by `GenerateAudio.java`. The four backgrounds are recordings from Freesound.org, read on 2026-12-24:

| File | Heard as | Recording | Author | Licence |
| --- | --- | --- | --- | --- |
| `amb_rain.ogg` | 빗소리 | [Rain_Loop](https://freesound.org/people/Snoopy20111/sounds/399072/) | Snoopy20111 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `amb_waves.ogg` | 파도 소리 | [Calm ocean waves](https://freesound.org/people/SamsterBirdies/sounds/578524/) | SamsterBirdies | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `amb_drone.ogg` | 싱잉볼 울림 | [Quartz crystal singing bowl](https://freesound.org/people/juskiddink/sounds/129219/) | juskiddink | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `bgm_dawn.ogg` | 시냇물 소리 | [Brook, Stream, flowing water](https://freesound.org/people/TRP/sounds/567730/) | TRP | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

The file names are the ids that settings keep, so a choice made before 3.8.0 still works. They no longer describe the sound.

Changes, made by `backgrounds.py` from the public high-quality previews: mixed to mono, low rumble removed, a part cut out, slow
changes of loudness evened (not for the waves), the end faded into the beginning, peaks limited, encoded as Ogg Vorbis. The app credits all four under 명상 > 배경 소리.
Each file ends with a copy of its first 150 ms, which the player overlaps when it repeats (`SEAM_MS`).
`audio.sha256` pins every file; `java scripts/meditation/GenerateAudio.java --check` compares them.
