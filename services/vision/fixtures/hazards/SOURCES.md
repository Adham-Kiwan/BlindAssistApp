# Hazard test photos (P8-T01)

Real photos for the proactive-warning check (`python check_fixtures.py hazards`, D-075). Drawn
doors do not work here: CLIP learned from photos, so the synthetic sign fixtures cannot test it.

All photos come from Wikimedia Commons and are **public domain or CC0** (no attribution required;
credited anyway). They were resized to at most 640 px on the long side (about a phone frame) and
saved as JPEG; nothing else was changed. No person is the subject of any photo.

What each group checks (expected answers in `../expected.json` → `hazards`):

- `door_*`, `stairs_*`, `obstacle_*`: the matching kind should be "likely".
- `hallway_*`: empty corridors (some with doors along the side walls); **no** kind should be
  likely. These are the false-alarm check.

| File | Commons page | Author | Licence |
| ---- | ------------ | ------ | ------- |
| `door_1.jpg` | [Door 070.jpg](https://commons.wikimedia.org/wiki/File:Door_070.jpg) | Nannarella | Public domain |
| `door_2.jpg` | [Old door, Alhama de Granada, Andalusia, Spain.jpg](https://commons.wikimedia.org/wiki/File:Old_door,_Alhama_de_Granada,_Andalusia,_Spain.jpg) | Jebulon | CC0 |
| `door_3.jpg` | [Main door Metropolis Athens Greece.jpg](https://commons.wikimedia.org/wiki/File:Main_door_Metropolis_Athens_Greece.jpg) | Jebulon | CC0 |
| `hallway_1.jpg` | [MUSTEL Hotel Knowledge City corridor passageway June 2025 R12S 02](https://commons.wikimedia.org/wiki/File:GD_%E5%BB%A3%E6%9D%B1_Guangdong_%E5%BB%A3%E5%B7%9E_Guangzhou_Huangpu_MUSTEL_Hotel_Knowledge_City_%E8%B5%B0%E5%BB%8A_corridor_passageway_June_2025_R12S_02.jpg) | MeiOLA 2290 WMENSZ | CC0 |
| `hallway_2.jpg` | [MUSTEL Hotel Knowledge City corridor passageway June 2025 R12S 05](https://commons.wikimedia.org/wiki/File:GD_%E5%BB%A3%E6%9D%B1_Guangdong_%E5%BB%A3%E5%B7%9E_Guangzhou_Huangpu_MUSTEL_Hotel_Knowledge_City_%E8%B5%B0%E5%BB%8A_corridor_passageway_June_2025_R12S_05.jpg) | MeiOLA 2290 WMENSZ | CC0 |
| `hallway_3.jpg` | [Hotel Corridor (184413335).jpeg](https://commons.wikimedia.org/wiki/File:Hotel_Corridor_(184413335).jpeg) | Uwe Jelting | CC0 |
| `hallway_4.jpg` | [Yue Long Hotel corridor December 2025 N13P 01](https://commons.wikimedia.org/wiki/File:GD_%E5%BB%A3%E6%9D%B1%E7%9C%81_Guangdong_DG_%E6%9D%B1%E8%8E%9E%E5%B8%82_DongGuan_%E7%B2%B5%E9%BE%8D%E9%85%92%E5%BA%97_Yue_Long_Hotel_corridor_December_2025_N13P_01.jpg) | HSOMWEI mATIWM Uatnm LUNGA | CC0 |
| `obstacle_1.jpg` | [Combination desk and chair in Katzen hallway.jpg](https://commons.wikimedia.org/wiki/File:Combination_desk_and_chair_in_Katzen_hallway.jpg) | Ser Amantio di Nicolao | CC0 |
| `obstacle_2.jpg` | [Orange wet floor caution tent in use in a bathroom 1.jpg](https://commons.wikimedia.org/wiki/File:Orange_wet_floor_caution_tent_in_use_in_a_bathroom_1.jpg) | Ser Amantio di Nicolao | CC0 |
| `obstacle_3.jpg` | [Moscow, Maroseyka Street, VTB advertising obstructing sidewalk 01.jpg](https://commons.wikimedia.org/wiki/File:Moscow,_Maroseyka_Street,_VTB_advertising_obstructing_sidewalk_01.jpg) | Retired electrician | CC0 |
| `stairs_1.jpg` | [Wooden stairs used to go up and down.jpg](https://commons.wikimedia.org/wiki/File:Wooden_stairs_used_to_go_up_and_down.jpg) | Julyro | CC0 |
| `stairs_2.jpg` | [Stairs down to Goodge Street Station 2021.jpg](https://commons.wikimedia.org/wiki/File:Stairs_down_to_Goodge_Street_Station_2021.jpg) | TheFrog001 | CC0 |
| `stairs_3.jpg` | [Staircase at Küppersmühle museum.jpg](https://commons.wikimedia.org/wiki/File:Staircase_at_K%C3%BCppersm%C3%BChle_museum.jpg) | Duesseljan | CC0 |

Note: `obstacle_2.jpg` (a wet-floor sign) is not one of YOLO's 80 classes, so the "something in
the centre" rule may not see it. It is kept on purpose as an honest hard case.
