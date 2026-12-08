/**
 * Curated global city catalog shared by the web app and Cloud Functions.
 * Zero runtime dependencies — pure TypeScript.
 */

export type WorldRegion =
  | "europe"
  | "north-america"
  | "south-america"
  | "asia"
  | "middle-east"
  | "africa"
  | "oceania";

export const WORLD_REGIONS: readonly WorldRegion[] = [
  "europe",
  "north-america",
  "south-america",
  "asia",
  "middle-east",
  "africa",
  "oceania",
] as const;

export interface WorldCity {
  id: string; // e.g. "london-gb", "warsaw-pl"
  nameEn: string;
  nameRu: string;
  countryEn: string;
  countryRu: string;
  region: WorldRegion;
  lat: number; // -90..90
  lng: number; // -180..180
  timezone: string; // valid IANA timezone (e.g. "Europe/London")
  iata: string | null; // 3-letter IATA airport/city code (e.g. "LON", "WAW", "JFK", "TYO") or null
}

type RawWorldCity = readonly [
  id: string,
  nameEn: string,
  nameRu: string,
  countryEn: string,
  countryRu: string,
  region: WorldRegion,
  lat: number,
  lng: number,
  timezone: string,
  iata: string | null,
];

const RAW_WORLD_CITIES: readonly RawWorldCity[] = [
  // ── Europe (84 cities) ─────────────────────────────────────────────────────
  ["london-gb", "London", "Лондон", "United Kingdom", "Великобритания", "europe", 51.5074, -0.1278, "Europe/London", "LON"],
  ["valencia-es", "Valencia", "Валенсия", "Spain", "Испания", "europe", 39.4699, -0.3763, "Europe/Madrid", "VLC"],
  ["paris-fr", "Paris", "Париж", "France", "Франция", "europe", 48.8566, 2.3522, "Europe/Paris", "PAR"],
  ["warsaw-pl", "Warsaw", "Варшава", "Poland", "Польша", "europe", 52.2297, 21.0122, "Europe/Warsaw", "WAW"],
  ["skopje-mk", "Skopje", "Скопье", "North Macedonia", "Северная Македония", "europe", 41.9981, 21.4254, "Europe/Skopje", "SKP"],
  ["athens-gr", "Athens", "Афины", "Greece", "Греция", "europe", 37.9838, 23.7275, "Europe/Athens", "ATH"],
  ["andorra-la-vella-ad", "Andorra la Vella", "Андорра-ла-Велья", "Andorra", "Андорра", "europe", 42.5063, 1.5218, "Europe/Andorra", null],
  ["san-marino-sm", "San Marino", "Сан-Марино", "San Marino", "Сан-Марино", "europe", 43.9356, 12.4473, "Europe/San_Marino", null],
  ["vaduz-li", "Vaduz", "Вадуц", "Liechtenstein", "Лихтенштейн", "europe", 47.1410, 9.5209, "Europe/Vaduz", null],
  ["reykjavik-is", "Reykjavík", "Рейкьявик", "Iceland", "Исландия", "europe", 64.1466, -21.9426, "Atlantic/Reykjavik", "REK"],
  ["dublin-ie", "Dublin", "Дублин", "Ireland", "Ирландия", "europe", 53.3498, -6.2603, "Europe/Dublin", "DUB"],
  ["belfast-gb", "Belfast", "Белфаст", "United Kingdom", "Великобритания", "europe", 54.5973, -5.9301, "Europe/London", "BFS"],
  ["edinburgh-gb", "Edinburgh", "Эдинбург", "United Kingdom", "Великобритания", "europe", 55.9533, -3.1883, "Europe/London", "EDI"],
  ["manchester-gb", "Manchester", "Манчестер", "United Kingdom", "Великобритания", "europe", 53.4808, -2.2426, "Europe/London", "MAN"],
  ["ponta-delgada-pt", "Ponta Delgada", "Понта-Делгада", "Portugal", "Португалия", "europe", 37.7412, -25.6756, "Atlantic/Azores", "PDL"],
  ["funchal-pt", "Funchal", "Фуншал", "Portugal", "Португалия", "europe", 32.6669, -16.9241, "Atlantic/Madeira", "FNC"],
  ["lisbon-pt", "Lisbon", "Лиссабон", "Portugal", "Португалия", "europe", 38.7223, -9.1393, "Europe/Lisbon", "LIS"],
  ["porto-pt", "Porto", "Порту", "Portugal", "Португалия", "europe", 41.1579, -8.6291, "Europe/Lisbon", "OPO"],
  ["las-palmas-es", "Las Palmas", "Лас-Пальмас", "Spain", "Испания", "europe", 28.1235, -15.4363, "Atlantic/Canary", "LPA"],
  ["madrid-es", "Madrid", "Мадрид", "Spain", "Испания", "europe", 40.4168, -3.7038, "Europe/Madrid", "MAD"],
  ["barcelona-es", "Barcelona", "Барселона", "Spain", "Испания", "europe", 41.3874, 2.1686, "Europe/Madrid", "BCN"],
  ["seville-es", "Seville", "Севилья", "Spain", "Испания", "europe", 37.3891, -5.9845, "Europe/Madrid", "SVQ"],
  ["bilbao-es", "Bilbao", "Бильбао", "Spain", "Испания", "europe", 43.2630, -2.9350, "Europe/Madrid", "BIO"],
  ["malaga-es", "Málaga", "Малага", "Spain", "Испания", "europe", 36.7213, -4.4214, "Europe/Madrid", "AGP"],
  ["bordeaux-fr", "Bordeaux", "Бордо", "France", "Франция", "europe", 44.8378, -0.5792, "Europe/Paris", "BOD"],
  ["lyon-fr", "Lyon", "Лион", "France", "Франция", "europe", 45.7640, 4.8357, "Europe/Paris", "LYS"],
  ["marseille-fr", "Marseille", "Марсель", "France", "Франция", "europe", 43.2965, 5.3698, "Europe/Paris", "MRS"],
  ["nice-fr", "Nice", "Ницца", "France", "Франция", "europe", 43.7102, 7.2620, "Europe/Paris", "NCE"],
  ["brussels-be", "Brussels", "Брюссель", "Belgium", "Бельгия", "europe", 50.8503, 4.3517, "Europe/Brussels", "BRU"],
  ["amsterdam-nl", "Amsterdam", "Амстердам", "Netherlands", "Нидерланды", "europe", 52.3676, 4.9041, "Europe/Amsterdam", "AMS"],
  ["luxembourg-lu", "Luxembourg", "Люксембург", "Luxembourg", "Люксембург", "europe", 49.6116, 6.1319, "Europe/Luxembourg", "LUX"],
  ["berlin-de", "Berlin", "Берлин", "Germany", "Германия", "europe", 52.5200, 13.4050, "Europe/Berlin", "BER"],
  ["munich-de", "Munich", "Мюнхен", "Germany", "Германия", "europe", 48.1351, 11.5820, "Europe/Berlin", "MUC"],
  ["frankfurt-de", "Frankfurt", "Франкфурт", "Germany", "Германия", "europe", 50.1109, 8.6821, "Europe/Berlin", "FRA"],
  ["hamburg-de", "Hamburg", "Гамбург", "Germany", "Германия", "europe", 53.5511, 9.9937, "Europe/Berlin", "HAM"],
  ["cologne-de", "Cologne", "Кёльн", "Germany", "Германия", "europe", 50.9375, 6.9603, "Europe/Berlin", "CGN"],
  ["zurich-ch", "Zürich", "Цюрих", "Switzerland", "Швейцария", "europe", 47.3769, 8.5417, "Europe/Zurich", "ZRH"],
  ["geneva-ch", "Geneva", "Женева", "Switzerland", "Швейцария", "europe", 46.2044, 6.1432, "Europe/Zurich", "GVA"],
  ["vienna-at", "Vienna", "Вена", "Austria", "Австрия", "europe", 48.2082, 16.3738, "Europe/Vienna", "VIE"],
  ["salzburg-at", "Salzburg", "Зальцбург", "Austria", "Австрия", "europe", 47.8095, 13.0550, "Europe/Vienna", "SZG"],
  ["rome-it", "Rome", "Рим", "Italy", "Италия", "europe", 41.9028, 12.4964, "Europe/Rome", "ROM"],
  ["milan-it", "Milan", "Милан", "Italy", "Италия", "europe", 45.4642, 9.1900, "Europe/Rome", "MIL"],
  ["venice-it", "Venice", "Венеция", "Italy", "Италия", "europe", 45.4408, 12.3155, "Europe/Rome", "VCE"],
  ["florence-it", "Florence", "Флоренция", "Italy", "Италия", "europe", 43.7696, 11.2558, "Europe/Rome", "FLR"],
  ["naples-it", "Naples", "Неаполь", "Italy", "Италия", "europe", 40.8518, 14.2681, "Europe/Rome", "NAP"],
  ["palermo-it", "Palermo", "Палермо", "Italy", "Италия", "europe", 38.1157, 13.3615, "Europe/Rome", "PMO"],
  ["valletta-mt", "Valletta", "Валлетта", "Malta", "Мальта", "europe", 35.8989, 14.5146, "Europe/Malta", "MLA"],
  ["copenhagen-dk", "Copenhagen", "Копенгаген", "Denmark", "Дания", "europe", 55.6761, 12.5683, "Europe/Copenhagen", "CPH"],
  ["oslo-no", "Oslo", "Осло", "Norway", "Норвегия", "europe", 59.9139, 10.7522, "Europe/Oslo", "OSL"],
  ["bergen-no", "Bergen", "Берген", "Norway", "Норвегия", "europe", 60.3913, 5.3221, "Europe/Oslo", "BGO"],
  ["tromso-no", "Tromsø", "Тромсё", "Norway", "Норвегия", "europe", 69.6492, 18.9553, "Europe/Oslo", "TOS"],
  ["stockholm-se", "Stockholm", "Стокгольм", "Sweden", "Швеция", "europe", 59.3293, 18.0686, "Europe/Stockholm", "STO"],
  ["gothenburg-se", "Gothenburg", "Гётеборг", "Sweden", "Швеция", "europe", 57.7089, 11.9746, "Europe/Stockholm", "GOT"],
  ["helsinki-fi", "Helsinki", "Хельсинки", "Finland", "Финляндия", "europe", 60.1699, 24.9384, "Europe/Helsinki", "HEL"],
  ["tallinn-ee", "Tallinn", "Таллин", "Estonia", "Эстония", "europe", 59.4370, 24.7536, "Europe/Tallinn", "TLL"],
  ["riga-lv", "Riga", "Рига", "Latvia", "Латвия", "europe", 56.9496, 24.1052, "Europe/Riga", "RIX"],
  ["vilnius-lt", "Vilnius", "Вильнюс", "Lithuania", "Литва", "europe", 54.6872, 25.2797, "Europe/Vilnius", "VNO"],
  ["krakow-pl", "Kraków", "Краков", "Poland", "Польша", "europe", 50.0647, 19.9450, "Europe/Warsaw", "KRK"],
  ["gdansk-pl", "Gdańsk", "Гданьск", "Poland", "Польша", "europe", 54.3520, 18.6466, "Europe/Warsaw", "GDN"],
  ["prague-cz", "Prague", "Прага", "Czechia", "Чехия", "europe", 50.0755, 14.4378, "Europe/Prague", "PRG"],
  ["bratislava-sk", "Bratislava", "Братислава", "Slovakia", "Словакия", "europe", 48.1486, 17.1077, "Europe/Bratislava", "BTS"],
  ["budapest-hu", "Budapest", "Будапешт", "Hungary", "Венгрия", "europe", 47.4979, 19.0402, "Europe/Budapest", "BUD"],
  ["ljubljana-si", "Ljubljana", "Любляна", "Slovenia", "Словения", "europe", 46.0569, 14.5058, "Europe/Ljubljana", "LJU"],
  ["zagreb-hr", "Zagreb", "Загреб", "Croatia", "Хорватия", "europe", 45.8150, 15.9819, "Europe/Zagreb", "ZAG"],
  ["belgrade-rs", "Belgrade", "Белград", "Serbia", "Сербия", "europe", 44.7866, 20.4489, "Europe/Belgrade", "BEG"],
  ["sarajevo-ba", "Sarajevo", "Сараево", "Bosnia and Herzegovina", "Босния и Герцеговина", "europe", 43.8563, 18.4131, "Europe/Sarajevo", "SJJ"],
  ["tirana-al", "Tirana", "Тирана", "Albania", "Албания", "europe", 41.3275, 19.8187, "Europe/Tirane", "TIA"],
  ["bucharest-ro", "Bucharest", "Бухарест", "Romania", "Румыния", "europe", 44.4268, 26.1025, "Europe/Bucharest", "BUH"],
  ["sofia-bg", "Sofia", "София", "Bulgaria", "Болгария", "europe", 42.6977, 23.3219, "Europe/Sofia", "SOF"],
  ["thessaloniki-gr", "Thessaloniki", "Салоники", "Greece", "Греция", "europe", 40.6401, 22.9444, "Europe/Athens", "SKG"],
  ["larnaca-cy", "Larnaca", "Ларнака", "Cyprus", "Кипр", "europe", 34.9167, 33.6292, "Asia/Nicosia", "LCA"],
  ["kyiv-ua", "Kyiv", "Киев", "Ukraine", "Украина", "europe", 50.4501, 30.5234, "Europe/Kyiv", "IEV"],
  ["lviv-ua", "Lviv", "Львов", "Ukraine", "Украина", "europe", 49.8397, 24.0297, "Europe/Kyiv", "LWO"],
  ["odesa-ua", "Odesa", "Одесса", "Ukraine", "Украина", "europe", 46.4825, 30.7233, "Europe/Kyiv", "ODS"],
  ["minsk-by", "Minsk", "Минск", "Belarus", "Беларусь", "europe", 53.9006, 27.5590, "Europe/Minsk", "MSQ"],
  ["chisinau-md", "Chișinău", "Кишинёв", "Moldova", "Молдова", "europe", 47.0105, 28.8638, "Europe/Chisinau", "RMO"],
  ["moscow-ru", "Moscow", "Москва", "Russia", "Россия", "europe", 55.7558, 37.6173, "Europe/Moscow", "MOW"],
  ["saint-petersburg-ru", "Saint Petersburg", "Санкт-Петербург", "Russia", "Россия", "europe", 59.9343, 30.3351, "Europe/Moscow", "LED"],
  ["kazan-ru", "Kazan", "Казань", "Russia", "Россия", "europe", 55.7961, 49.1064, "Europe/Moscow", "KZN"],
  ["sochi-ru", "Sochi", "Сочи", "Russia", "Россия", "europe", 43.5855, 39.7231, "Europe/Moscow", "AER"],
  ["tbilisi-ge", "Tbilisi", "Тбилиси", "Georgia", "Грузия", "europe", 41.7151, 44.8271, "Asia/Tbilisi", "TBS"],
  ["yerevan-am", "Yerevan", "Ереван", "Armenia", "Армения", "europe", 40.1792, 44.4991, "Asia/Yerevan", "EVN"],
  ["istanbul-tr", "Istanbul", "Стамбул", "Turkey", "Турция", "europe", 41.0082, 28.9784, "Europe/Istanbul", "IST"],
  ["ankara-tr", "Ankara", "Анкара", "Turkey", "Турция", "europe", 39.9334, 32.8597, "Europe/Istanbul", "ANK"],

  // ── North America (57 cities) ──────────────────────────────────────────────
  ["honolulu-us", "Honolulu", "Гонолулу", "United States", "США", "north-america", 21.3069, -157.8583, "Pacific/Honolulu", "HNL"],
  ["anchorage-us", "Anchorage", "Анкоридж", "United States", "США", "north-america", 61.2181, -149.9003, "America/Anchorage", "ANC"],
  ["juneau-us", "Juneau", "Джуно", "United States", "США", "north-america", 58.3019, -134.4197, "America/Juneau", "JNU"],
  ["seattle-us", "Seattle", "Сиэтл", "United States", "США", "north-america", 47.6062, -122.3321, "America/Los_Angeles", "SEA"],
  ["portland-us", "Portland", "Портленд", "United States", "США", "north-america", 45.5152, -122.6784, "America/Los_Angeles", "PDX"],
  ["san-francisco-us", "San Francisco", "Сан-Франциско", "United States", "США", "north-america", 37.7749, -122.4194, "America/Los_Angeles", "SFO"],
  ["los-angeles-us", "Los Angeles", "Лос-Анджелес", "United States", "США", "north-america", 34.0522, -118.2437, "America/Los_Angeles", "LAX"],
  ["san-diego-us", "San Diego", "Сан-Диего", "United States", "США", "north-america", 32.7157, -117.1611, "America/Los_Angeles", "SAN"],
  ["las-vegas-us", "Las Vegas", "Лас-Вегас", "United States", "США", "north-america", 36.1699, -115.1398, "America/Los_Angeles", "LAS"],
  ["phoenix-us", "Phoenix", "Финикс", "United States", "США", "north-america", 33.4484, -112.0740, "America/Phoenix", "PHX"],
  ["salt-lake-city-us", "Salt Lake City", "Солт-Лейк-Сити", "United States", "США", "north-america", 40.7608, -111.8910, "America/Denver", "SLC"],
  ["albuquerque-us", "Albuquerque", "Альбукерке", "United States", "США", "north-america", 35.0844, -106.6504, "America/Denver", "ABQ"],
  ["denver-us", "Denver", "Денвер", "United States", "США", "north-america", 39.7392, -104.9903, "America/Denver", "DEN"],
  ["austin-us", "Austin", "Остин", "United States", "США", "north-america", 30.2672, -97.7431, "America/Chicago", "AUS"],
  ["dallas-us", "Dallas", "Даллас", "United States", "США", "north-america", 32.7767, -96.7970, "America/Chicago", "DFW"],
  ["houston-us", "Houston", "Хьюстон", "United States", "США", "north-america", 29.7604, -95.3698, "America/Chicago", "IAH"],
  ["kansas-city-us", "Kansas City", "Канзас-Сити", "United States", "США", "north-america", 39.0997, -94.5786, "America/Chicago", "MCI"],
  ["minneapolis-us", "Minneapolis", "Миннеаполис", "United States", "США", "north-america", 44.9778, -93.2650, "America/Chicago", "MSP"],
  ["new-orleans-us", "New Orleans", "Новый Орлеан", "United States", "США", "north-america", 29.9511, -90.0715, "America/Chicago", "MSY"],
  ["chicago-us", "Chicago", "Чикаго", "United States", "США", "north-america", 41.8781, -87.6298, "America/Chicago", "CHI"],
  ["nashville-us", "Nashville", "Нэшвилл", "United States", "США", "north-america", 36.1627, -86.7816, "America/Chicago", "BNA"],
  ["atlanta-us", "Atlanta", "Атланта", "United States", "США", "north-america", 33.7490, -84.3880, "America/New_York", "ATL"],
  ["detroit-us", "Detroit", "Детройт", "United States", "США", "north-america", 42.3314, -83.0458, "America/Detroit", "DTW"],
  ["orlando-us", "Orlando", "Орландо", "United States", "США", "north-america", 28.5383, -81.3792, "America/New_York", "MCO"],
  ["charlotte-us", "Charlotte", "Шарлотт", "United States", "США", "north-america", 35.2271, -80.8431, "America/New_York", "CLT"],
  ["miami-us", "Miami", "Майами", "United States", "США", "north-america", 25.7617, -80.1918, "America/New_York", "MIA"],
  ["washington-us", "Washington", "Вашингтон", "United States", "США", "north-america", 38.9072, -77.0369, "America/New_York", "WAS"],
  ["philadelphia-us", "Philadelphia", "Филадельфия", "United States", "США", "north-america", 39.9526, -75.1652, "America/New_York", "PHL"],
  ["new-york-us", "New York", "Нью-Йорк", "United States", "США", "north-america", 40.7128, -74.0060, "America/New_York", "NYC"],
  ["boston-us", "Boston", "Бостон", "United States", "США", "north-america", 42.3601, -71.0589, "America/New_York", "BOS"],
  ["vancouver-ca", "Vancouver", "Ванкувер", "Canada", "Канада", "north-america", 49.2827, -123.1207, "America/Vancouver", "YVR"],
  ["calgary-ca", "Calgary", "Калгари", "Canada", "Канада", "north-america", 51.0447, -114.0719, "America/Edmonton", "YYC"],
  ["edmonton-ca", "Edmonton", "Эдмонтон", "Canada", "Канада", "north-america", 53.5461, -113.4938, "America/Edmonton", "YEG"],
  ["winnipeg-ca", "Winnipeg", "Виннипег", "Canada", "Канада", "north-america", 49.8951, -97.1384, "America/Winnipeg", "YWG"],
  ["toronto-ca", "Toronto", "Торонто", "Canada", "Канада", "north-america", 43.6532, -79.3832, "America/Toronto", "YTO"],
  ["ottawa-ca", "Ottawa", "Оттава", "Canada", "Канада", "north-america", 45.4215, -75.6972, "America/Toronto", "YOW"],
  ["montreal-ca", "Montréal", "Монреаль", "Canada", "Канада", "north-america", 45.5017, -73.5673, "America/Toronto", "YMQ"],
  ["halifax-ca", "Halifax", "Галифакс", "Canada", "Канада", "north-america", 44.6488, -63.5752, "America/Halifax", "YHZ"],
  ["st-johns-ca", "St. John's", "Сент-Джонс", "Canada", "Канада", "north-america", 47.5615, -52.7126, "America/St_Johns", "YYT"],
  ["nuuk-gl", "Nuuk", "Нуук", "Greenland", "Гренландия", "north-america", 64.1814, -51.7216, "America/Nuuk", "GOH"],
  ["tijuana-mx", "Tijuana", "Тихуана", "Mexico", "Мексика", "north-america", 32.5149, -117.0382, "America/Tijuana", "TIJ"],
  ["guadalajara-mx", "Guadalajara", "Гвадалахара", "Mexico", "Мексика", "north-america", 20.6597, -103.3496, "America/Mexico_City", "GDL"],
  ["monterrey-mx", "Monterrey", "Монтеррей", "Mexico", "Мексика", "north-america", 25.6866, -100.3161, "America/Monterrey", "MTY"],
  ["mexico-city-mx", "Mexico City", "Мехико", "Mexico", "Мексика", "north-america", 19.4326, -99.1332, "America/Mexico_City", "MEX"],
  ["merida-mx", "Mérida", "Мерида", "Mexico", "Мексика", "north-america", 20.9674, -89.5926, "America/Merida", "MID"],
  ["cancun-mx", "Cancún", "Канкун", "Mexico", "Мексика", "north-america", 21.1619, -86.8515, "America/Cancun", "CUN"],
  ["guatemala-city-gt", "Guatemala City", "Гватемала", "Guatemala", "Гватемала", "north-america", 14.6349, -90.5069, "America/Guatemala", "GUA"],
  ["san-salvador-sv", "San Salvador", "Сан-Сальвадор", "El Salvador", "Сальвадор", "north-america", 13.6929, -89.2182, "America/El_Salvador", "SAL"],
  ["san-jose-cr", "San José", "Сан-Хосе", "Costa Rica", "Коста-Рика", "north-america", 9.9281, -84.0907, "America/Costa_Rica", "SJO"],
  ["panama-city-pa", "Panama City", "Панама", "Panama", "Панама", "north-america", 8.9824, -79.5199, "America/Panama", "PTY"],
  ["havana-cu", "Havana", "Гавана", "Cuba", "Куба", "north-america", 23.1136, -82.3666, "America/Havana", "HAV"],
  ["nassau-bs", "Nassau", "Нассау", "Bahamas", "Багамы", "north-america", 25.0443, -77.3504, "America/Nassau", "NAS"],
  ["kingston-jm", "Kingston", "Кингстон", "Jamaica", "Ямайка", "north-america", 17.9712, -76.7936, "America/Jamaica", "KIN"],
  ["santo-domingo-do", "Santo Domingo", "Санто-Доминго", "Dominican Republic", "Доминиканская Республика", "north-america", 18.4861, -69.9312, "America/Santo_Domingo", "SDQ"],
  ["san-juan-pr", "San Juan", "Сан-Хуан", "Puerto Rico", "Пуэрто-Рико", "north-america", 18.4655, -66.1057, "America/Puerto_Rico", "SJU"],
  ["port-of-spain-tt", "Port of Spain", "Порт-оф-Спейн", "Trinidad and Tobago", "Тринидад и Тобаго", "north-america", 10.6549, -61.5019, "America/Port_of_Spain", "POS"],
  ["bridgetown-bb", "Bridgetown", "Бриджтаун", "Barbados", "Барбадос", "north-america", 13.0969, -59.6145, "America/Barbados", "BGI"],

  // ── South America (30 cities) ──────────────────────────────────────────────
  ["bogota-co", "Bogotá", "Богота", "Colombia", "Колумбия", "south-america", 4.7110, -74.0721, "America/Bogota", "BOG"],
  ["medellin-co", "Medellín", "Медельин", "Colombia", "Колумбия", "south-america", 6.2442, -75.5812, "America/Bogota", "MDE"],
  ["cartagena-co", "Cartagena", "Картахена", "Colombia", "Колумбия", "south-america", 10.3910, -75.4794, "America/Bogota", "CTG"],
  ["caracas-ve", "Caracas", "Каракас", "Venezuela", "Венесуэла", "south-america", 10.4806, -66.9036, "America/Caracas", "CCS"],
  ["georgetown-gy", "Georgetown", "Джорджтаун", "Guyana", "Гайана", "south-america", 6.8013, -58.1551, "America/Guyana", "GEO"],
  ["quito-ec", "Quito", "Кито", "Ecuador", "Эквадор", "south-america", -0.1807, -78.4678, "America/Guayaquil", "UIO"],
  ["guayaquil-ec", "Guayaquil", "Гуаякиль", "Ecuador", "Эквадор", "south-america", -2.1894, -79.8891, "America/Guayaquil", "GYE"],
  ["lima-pe", "Lima", "Лима", "Peru", "Перу", "south-america", -12.0464, -77.0428, "America/Lima", "LIM"],
  ["cusco-pe", "Cusco", "Куско", "Peru", "Перу", "south-america", -13.5319, -71.9675, "America/Lima", "CUZ"],
  ["la-paz-bo", "La Paz", "Ла-Пас", "Bolivia", "Боливия", "south-america", -16.4897, -68.1193, "America/La_Paz", "LPB"],
  ["santa-cruz-bo", "Santa Cruz de la Sierra", "Санта-Крус-де-ла-Сьерра", "Bolivia", "Боливия", "south-america", -17.7833, -63.1821, "America/La_Paz", "VVI"],
  ["antofagasta-cl", "Antofagasta", "Антофагаста", "Chile", "Чили", "south-america", -23.6509, -70.3975, "America/Santiago", "ANF"],
  ["santiago-cl", "Santiago", "Сантьяго", "Chile", "Чили", "south-america", -33.4489, -70.6693, "America/Santiago", "SCL"],
  ["punta-arenas-cl", "Punta Arenas", "Пунта-Аренас", "Chile", "Чили", "south-america", -53.1638, -70.9171, "America/Punta_Arenas", "PUQ"],
  ["asuncion-py", "Asunción", "Асунсьон", "Paraguay", "Парагвай", "south-america", -25.2637, -57.5759, "America/Asuncion", "ASU"],
  ["montevideo-uy", "Montevideo", "Монтевидео", "Uruguay", "Уругвай", "south-america", -34.9011, -56.1645, "America/Montevideo", "MVD"],
  ["buenos-aires-ar", "Buenos Aires", "Буэнос-Айрес", "Argentina", "Аргентина", "south-america", -34.6037, -58.3816, "America/Argentina/Buenos_Aires", "BUE"],
  ["cordoba-ar", "Córdoba", "Кордова", "Argentina", "Аргентина", "south-america", -31.4201, -64.1888, "America/Argentina/Cordoba", "COR"],
  ["mendoza-ar", "Mendoza", "Мендоса", "Argentina", "Аргентина", "south-america", -32.8895, -68.8458, "America/Argentina/Mendoza", "MDZ"],
  ["ushuaia-ar", "Ushuaia", "Ушуая", "Argentina", "Аргентина", "south-america", -54.8019, -68.3030, "America/Argentina/Ushuaia", "USH"],
  ["sao-paulo-br", "São Paulo", "Сан-Паулу", "Brazil", "Бразилия", "south-america", -23.5505, -46.6333, "America/Sao_Paulo", "SAO"],
  ["rio-de-janeiro-br", "Rio de Janeiro", "Рио-де-Жанейро", "Brazil", "Бразилия", "south-america", -22.9068, -43.1729, "America/Sao_Paulo", "RIO"],
  ["brasilia-br", "Brasília", "Бразилиа", "Brazil", "Бразилия", "south-america", -15.7975, -47.8919, "America/Sao_Paulo", "BSB"],
  ["belo-horizonte-br", "Belo Horizonte", "Белу-Оризонти", "Brazil", "Бразилия", "south-america", -19.9167, -43.9345, "America/Sao_Paulo", "BHZ"],
  ["salvador-br", "Salvador", "Салвадор", "Brazil", "Бразилия", "south-america", -12.9714, -38.5014, "America/Bahia", "SSA"],
  ["recife-br", "Recife", "Ресифи", "Brazil", "Бразилия", "south-america", -8.0476, -34.8770, "America/Recife", "REC"],
  ["fortaleza-br", "Fortaleza", "Форталеза", "Brazil", "Бразилия", "south-america", -3.7172, -38.5433, "America/Fortaleza", "FOR"],
  ["manaus-br", "Manaus", "Манаус", "Brazil", "Бразилия", "south-america", -3.1190, -60.0217, "America/Manaus", "MAO"],
  ["belem-br", "Belém", "Белен", "Brazil", "Бразилия", "south-america", -1.4558, -48.4902, "America/Belem", "BEL"],
  ["porto-alegre-br", "Porto Alegre", "Порту-Алегри", "Brazil", "Бразилия", "south-america", -30.0346, -51.2177, "America/Sao_Paulo", "POA"],

  // ── Middle East (20 cities) ────────────────────────────────────────────────
  ["dubai-ae", "Dubai", "Дубай", "United Arab Emirates", "ОАЭ", "middle-east", 25.2048, 55.2708, "Asia/Dubai", "DXB"],
  ["abu-dhabi-ae", "Abu Dhabi", "Абу-Даби", "United Arab Emirates", "ОАЭ", "middle-east", 24.4539, 54.3773, "Asia/Dubai", "AUH"],
  ["riyadh-sa", "Riyadh", "Эр-Рияд", "Saudi Arabia", "Саудовская Аравия", "middle-east", 24.7136, 46.6753, "Asia/Riyadh", "RUH"],
  ["jeddah-sa", "Jeddah", "Джидда", "Saudi Arabia", "Саудовская Аравия", "middle-east", 21.4858, 39.1925, "Asia/Riyadh", "JED"],
  ["dammam-sa", "Dammam", "Даммам", "Saudi Arabia", "Саудовская Аравия", "middle-east", 26.4207, 50.0888, "Asia/Riyadh", "DMM"],
  ["doha-qa", "Doha", "Доха", "Qatar", "Катар", "middle-east", 25.2854, 51.5310, "Asia/Qatar", "DOH"],
  ["muscat-om", "Muscat", "Маскат", "Oman", "Оман", "middle-east", 23.5880, 58.3829, "Asia/Muscat", "MCT"],
  ["kuwait-city-kw", "Kuwait City", "Эль-Кувейт", "Kuwait", "Кувейт", "middle-east", 29.3759, 47.9774, "Asia/Kuwait", "KWI"],
  ["manama-bh", "Manama", "Манама", "Bahrain", "Бахрейн", "middle-east", 26.2285, 50.5860, "Asia/Bahrain", "BAH"],
  ["tel-aviv-il", "Tel Aviv", "Тель-Авив", "Israel", "Израиль", "middle-east", 32.0853, 34.7818, "Asia/Jerusalem", "TLV"],
  ["jerusalem-il", "Jerusalem", "Иерусалим", "Israel", "Израиль", "middle-east", 31.7683, 35.2137, "Asia/Jerusalem", null],
  ["amman-jo", "Amman", "Амман", "Jordan", "Иордания", "middle-east", 31.9454, 35.9284, "Asia/Amman", "AMM"],
  ["beirut-lb", "Beirut", "Бейрут", "Lebanon", "Ливан", "middle-east", 33.8938, 35.5018, "Asia/Beirut", "BEY"],
  ["baghdad-iq", "Baghdad", "Багдад", "Iraq", "Ирак", "middle-east", 33.3152, 44.3661, "Asia/Baghdad", "BGW"],
  ["erbil-iq", "Erbil", "Эрбиль", "Iraq", "Ирак", "middle-east", 36.1911, 44.0092, "Asia/Baghdad", "EBL"],
  ["tehran-ir", "Tehran", "Тегеран", "Iran", "Иран", "middle-east", 35.6892, 51.3890, "Asia/Tehran", "THR"],
  ["isfahan-ir", "Isfahan", "Исфахан", "Iran", "Иран", "middle-east", 32.6546, 51.6680, "Asia/Tehran", "IFN"],
  ["shiraz-ir", "Shiraz", "Шираз", "Iran", "Иран", "middle-east", 29.5918, 52.5837, "Asia/Tehran", "SYZ"],
  ["mashhad-ir", "Mashhad", "Мешхед", "Iran", "Иран", "middle-east", 36.2605, 59.6168, "Asia/Tehran", "MHD"],
  ["baku-az", "Baku", "Баку", "Azerbaijan", "Азербайджан", "middle-east", 40.4093, 49.8671, "Asia/Baku", "BAK"],

  // ── Asia (67 cities) ───────────────────────────────────────────────────────
  ["yekaterinburg-ru", "Yekaterinburg", "Екатеринбург", "Russia", "Россия", "asia", 56.8389, 60.6057, "Asia/Yekaterinburg", "SVX"],
  ["novosibirsk-ru", "Novosibirsk", "Новосибирск", "Russia", "Россия", "asia", 55.0084, 82.9357, "Asia/Novosibirsk", "OVB"],
  ["krasnoyarsk-ru", "Krasnoyarsk", "Красноярск", "Russia", "Россия", "asia", 56.0153, 92.8932, "Asia/Krasnoyarsk", "KJA"],
  ["irkutsk-ru", "Irkutsk", "Иркутск", "Russia", "Россия", "asia", 52.2869, 104.3050, "Asia/Irkutsk", "IKT"],
  ["yakutsk-ru", "Yakutsk", "Якутск", "Russia", "Россия", "asia", 62.0355, 129.6755, "Asia/Yakutsk", "YKS"],
  ["vladivostok-ru", "Vladivostok", "Владивосток", "Russia", "Россия", "asia", 43.1155, 131.8855, "Asia/Vladivostok", "VVO"],
  ["petropavlovsk-kamchatsky-ru", "Petropavlovsk-Kamchatsky", "Петропавловск-Камчатский", "Russia", "Россия", "asia", 53.0245, 158.6435, "Asia/Kamchatka", "PKC"],
  ["astana-kz", "Astana", "Астана", "Kazakhstan", "Казахстан", "asia", 51.1694, 71.4491, "Asia/Almaty", "NQZ"],
  ["almaty-kz", "Almaty", "Алматы", "Kazakhstan", "Казахстан", "asia", 43.2220, 76.8512, "Asia/Almaty", "ALA"],
  ["tashkent-uz", "Tashkent", "Ташкент", "Uzbekistan", "Узбекистан", "asia", 41.2995, 69.2401, "Asia/Tashkent", "TAS"],
  ["samarkand-uz", "Samarkand", "Самарканд", "Uzbekistan", "Узбекистан", "asia", 39.6542, 66.9597, "Asia/Samarkand", "SKD"],
  ["bishkek-kg", "Bishkek", "Бишкек", "Kyrgyzstan", "Кыргызстан", "asia", 42.8746, 74.5698, "Asia/Bishkek", "FRU"],
  ["ulaanbaatar-mn", "Ulaanbaatar", "Улан-Батор", "Mongolia", "Монголия", "asia", 47.8864, 106.9057, "Asia/Ulaanbaatar", "ULN"],
  ["karachi-pk", "Karachi", "Карачи", "Pakistan", "Пакистан", "asia", 24.8607, 67.0011, "Asia/Karachi", "KHI"],
  ["lahore-pk", "Lahore", "Лахор", "Pakistan", "Пакистан", "asia", 31.5204, 74.3587, "Asia/Karachi", "LHE"],
  ["islamabad-pk", "Islamabad", "Исламабад", "Pakistan", "Пакистан", "asia", 33.6844, 73.0479, "Asia/Karachi", "ISB"],
  ["new-delhi-in", "New Delhi", "Нью-Дели", "India", "Индия", "asia", 28.6139, 77.2090, "Asia/Kolkata", "DEL"],
  ["mumbai-in", "Mumbai", "Мумбаи", "India", "Индия", "asia", 19.0760, 72.8777, "Asia/Kolkata", "BOM"],
  ["bengaluru-in", "Bengaluru", "Бангалор", "India", "Индия", "asia", 12.9716, 77.5946, "Asia/Kolkata", "BLR"],
  ["chennai-in", "Chennai", "Ченнаи", "India", "Индия", "asia", 13.0827, 80.2707, "Asia/Kolkata", "MAA"],
  ["kolkata-in", "Kolkata", "Калькутта", "India", "Индия", "asia", 22.5726, 88.3639, "Asia/Kolkata", "CCU"],
  ["hyderabad-in", "Hyderabad", "Хайдарабад", "India", "Индия", "asia", 17.3850, 78.4867, "Asia/Kolkata", "HYD"],
  ["ahmedabad-in", "Ahmedabad", "Ахмадабад", "India", "Индия", "asia", 23.0225, 72.5714, "Asia/Kolkata", "AMD"],
  ["jaipur-in", "Jaipur", "Джайпур", "India", "Индия", "asia", 26.9124, 75.7873, "Asia/Kolkata", "JAI"],
  ["kochi-in", "Kochi", "Кочи", "India", "Индия", "asia", 9.9312, 76.2673, "Asia/Kolkata", "COK"],
  ["kathmandu-np", "Kathmandu", "Катманду", "Nepal", "Непал", "asia", 27.7172, 85.3240, "Asia/Kathmandu", "KTM"],
  ["dhaka-bd", "Dhaka", "Дакка", "Bangladesh", "Бангладеш", "asia", 23.8103, 90.4125, "Asia/Dhaka", "DAC"],
  ["colombo-lk", "Colombo", "Коломбо", "Sri Lanka", "Шри-Ланка", "asia", 6.9271, 79.8612, "Asia/Colombo", "CMB"],
  ["male-mv", "Malé", "Мале", "Maldives", "Мальдивы", "asia", 4.1755, 73.5093, "Indian/Maldives", "MLE"],
  ["yangon-mm", "Yangon", "Янгон", "Myanmar", "Мьянма", "asia", 16.8661, 96.1951, "Asia/Yangon", "RGN"],
  ["bangkok-th", "Bangkok", "Бангкок", "Thailand", "Таиланд", "asia", 13.7563, 100.5018, "Asia/Bangkok", "BKK"],
  ["chiang-mai-th", "Chiang Mai", "Чиангмай", "Thailand", "Таиланд", "asia", 18.7883, 98.9853, "Asia/Bangkok", "CNX"],
  ["phuket-th", "Phuket", "Пхукет", "Thailand", "Таиланд", "asia", 7.8804, 98.3923, "Asia/Bangkok", "HKT"],
  ["phnom-penh-kh", "Phnom Penh", "Пномпень", "Cambodia", "Камбоджа", "asia", 11.5564, 104.9282, "Asia/Phnom_Penh", "PNH"],
  ["hanoi-vn", "Hanoi", "Ханой", "Vietnam", "Вьетнам", "asia", 21.0285, 105.8542, "Asia/Ho_Chi_Minh", "HAN"],
  ["ho-chi-minh-city-vn", "Ho Chi Minh City", "Хошимин", "Vietnam", "Вьетнам", "asia", 10.8231, 106.6297, "Asia/Ho_Chi_Minh", "SGN"],
  ["da-nang-vn", "Da Nang", "Дананг", "Vietnam", "Вьетнам", "asia", 16.0544, 108.2022, "Asia/Ho_Chi_Minh", "DAD"],
  ["kuala-lumpur-my", "Kuala Lumpur", "Куала-Лумпур", "Malaysia", "Малайзия", "asia", 3.1390, 101.6869, "Asia/Kuala_Lumpur", "KUL"],
  ["singapore-sg", "Singapore", "Сингапур", "Singapore", "Сингапур", "asia", 1.3521, 103.8198, "Asia/Singapore", "SIN"],
  ["jakarta-id", "Jakarta", "Джакарта", "Indonesia", "Индонезия", "asia", -6.2088, 106.8456, "Asia/Jakarta", "JKT"],
  ["surabaya-id", "Surabaya", "Сурабая", "Indonesia", "Индонезия", "asia", -7.2575, 112.7521, "Asia/Jakarta", "SUB"],
  ["denpasar-id", "Denpasar", "Денпасар", "Indonesia", "Индонезия", "asia", -8.6705, 115.2126, "Asia/Makassar", "DPS"],
  ["manila-ph", "Manila", "Манила", "Philippines", "Филиппины", "asia", 14.5995, 120.9842, "Asia/Manila", "MNL"],
  ["cebu-ph", "Cebu", "Себу", "Philippines", "Филиппины", "asia", 10.3157, 123.8854, "Asia/Manila", "CEB"],
  ["urumqi-cn", "Ürümqi", "Урумчи", "China", "Китай", "asia", 43.8256, 87.6168, "Asia/Urumqi", "URC"],
  ["kunming-cn", "Kunming", "Куньмин", "China", "Китай", "asia", 25.0389, 102.7183, "Asia/Shanghai", "KMG"],
  ["chengdu-cn", "Chengdu", "Чэнду", "China", "Китай", "asia", 30.5728, 104.0668, "Asia/Shanghai", "CTU"],
  ["chongqing-cn", "Chongqing", "Чунцин", "China", "Китай", "asia", 29.5630, 106.5516, "Asia/Shanghai", "CKG"],
  ["xian-cn", "Xi'an", "Сиань", "China", "Китай", "asia", 34.3416, 108.9398, "Asia/Shanghai", "XIY"],
  ["guangzhou-cn", "Guangzhou", "Гуанчжоу", "China", "Китай", "asia", 23.1291, 113.2644, "Asia/Shanghai", "CAN"],
  ["shenzhen-cn", "Shenzhen", "Шэньчжэнь", "China", "Китай", "asia", 22.5431, 114.0579, "Asia/Shanghai", "SZX"],
  ["wuhan-cn", "Wuhan", "Ухань", "China", "Китай", "asia", 30.5928, 114.3055, "Asia/Shanghai", "WUH"],
  ["beijing-cn", "Beijing", "Пекин", "China", "Китай", "asia", 39.9042, 116.4074, "Asia/Shanghai", "BJS"],
  ["hangzhou-cn", "Hangzhou", "Ханчжоу", "China", "Китай", "asia", 30.2741, 120.1551, "Asia/Shanghai", "HGH"],
  ["shanghai-cn", "Shanghai", "Шанхай", "China", "Китай", "asia", 31.2304, 121.4737, "Asia/Shanghai", "SHA"],
  ["harbin-cn", "Harbin", "Харбин", "China", "Китай", "asia", 45.8038, 126.5349, "Asia/Shanghai", "HRB"],
  ["hong-kong-hk", "Hong Kong", "Гонконг", "Hong Kong", "Гонконг", "asia", 22.3193, 114.1694, "Asia/Hong_Kong", "HKG"],
  ["taipei-tw", "Taipei", "Тайбэй", "Taiwan", "Тайвань", "asia", 25.0330, 121.5654, "Asia/Taipei", "TPE"],
  ["kaohsiung-tw", "Kaohsiung", "Гаосюн", "Taiwan", "Тайвань", "asia", 22.6273, 120.3014, "Asia/Taipei", "KHH"],
  ["seoul-kr", "Seoul", "Сеул", "South Korea", "Южная Корея", "asia", 37.5665, 126.9780, "Asia/Seoul", "SEL"],
  ["busan-kr", "Busan", "Пусан", "South Korea", "Южная Корея", "asia", 35.1796, 129.0756, "Asia/Seoul", "PUS"],
  ["naha-jp", "Naha", "Наха", "Japan", "Япония", "asia", 26.2124, 127.6809, "Asia/Tokyo", "OKA"],
  ["fukuoka-jp", "Fukuoka", "Фукуока", "Japan", "Япония", "asia", 33.5902, 130.4017, "Asia/Tokyo", "FUK"],
  ["osaka-jp", "Osaka", "Осака", "Japan", "Япония", "asia", 34.6937, 135.5023, "Asia/Tokyo", "OSA"],
  ["nagoya-jp", "Nagoya", "Нагоя", "Japan", "Япония", "asia", 35.1815, 136.9066, "Asia/Tokyo", "NGO"],
  ["tokyo-jp", "Tokyo", "Токио", "Japan", "Япония", "asia", 35.6762, 139.6503, "Asia/Tokyo", "TYO"],
  ["sapporo-jp", "Sapporo", "Саппоро", "Japan", "Япония", "asia", 43.0618, 141.3545, "Asia/Tokyo", "SPK"],

  // ── Africa (36 cities) ─────────────────────────────────────────────────────
  ["accra-gh", "Accra", "Аккра", "Ghana", "Гана", "africa", 5.6037, -0.1870, "Africa/Accra", "ACC"],
  ["kananga-cd", "Kananga", "Кананга", "DR Congo", "ДР Конго", "africa", -5.8962, 22.4166, "Africa/Lubumbashi", "KGA"],
  ["praia-cv", "Praia", "Прая", "Cabo Verde", "Кабо-Верде", "africa", 14.9331, -23.5133, "Atlantic/Cape_Verde", "RAI"],
  ["dakar-sn", "Dakar", "Дакар", "Senegal", "Сенегал", "africa", 14.7167, -17.4677, "Africa/Dakar", "DKR"],
  ["bamako-ml", "Bamako", "Бамако", "Mali", "Мали", "africa", 12.6392, -8.0029, "Africa/Bamako", "BKO"],
  ["marrakesh-ma", "Marrakesh", "Марракеш", "Morocco", "Марокко", "africa", 31.6295, -7.9811, "Africa/Casablanca", "RAK"],
  ["casablanca-ma", "Casablanca", "Касабланка", "Morocco", "Марокко", "africa", 33.5731, -7.5898, "Africa/Casablanca", "CAS"],
  ["abidjan-ci", "Abidjan", "Абиджан", "Côte d'Ivoire", "Кот-д'Ивуар", "africa", 5.3600, -4.0083, "Africa/Abidjan", "ABJ"],
  ["algiers-dz", "Algiers", "Алжир", "Algeria", "Алжир", "africa", 36.7538, 3.0588, "Africa/Algiers", "ALG"],
  ["lagos-ng", "Lagos", "Лагос", "Nigeria", "Нигерия", "africa", 6.5244, 3.3792, "Africa/Lagos", "LOS"],
  ["abuja-ng", "Abuja", "Абуджа", "Nigeria", "Нигерия", "africa", 9.0765, 7.3986, "Africa/Lagos", "ABV"],
  ["douala-cm", "Douala", "Дуала", "Cameroon", "Камерун", "africa", 4.0511, 9.7679, "Africa/Douala", "DLA"],
  ["tunis-tn", "Tunis", "Тунис", "Tunisia", "Тунис", "africa", 36.8065, 10.1815, "Africa/Tunis", "TUN"],
  ["yaounde-cm", "Yaoundé", "Яунде", "Cameroon", "Камерун", "africa", 3.8480, 11.5021, "Africa/Douala", "YAO"],
  ["tripoli-ly", "Tripoli", "Триполи", "Libya", "Ливия", "africa", 32.8872, 13.1913, "Africa/Tripoli", "TIP"],
  ["luanda-ao", "Luanda", "Луанда", "Angola", "Ангола", "africa", -8.8390, 13.2894, "Africa/Luanda", "LAD"],
  ["kinshasa-cd", "Kinshasa", "Киншаса", "DR Congo", "ДР Конго", "africa", -4.4419, 15.2663, "Africa/Kinshasa", "FIH"],
  ["windhoek-na", "Windhoek", "Виндхук", "Namibia", "Намибия", "africa", -22.5609, 17.0658, "Africa/Windhoek", "WDH"],
  ["cape-town-za", "Cape Town", "Кейптаун", "South Africa", "ЮАР", "africa", -33.9249, 18.4241, "Africa/Johannesburg", "CPT"],
  ["gaborone-bw", "Gaborone", "Габороне", "Botswana", "Ботсвана", "africa", -24.6282, 25.9231, "Africa/Gaborone", "GBE"],
  ["lubumbashi-cd", "Lubumbashi", "Лубумбаши", "DR Congo", "ДР Конго", "africa", -11.6876, 27.5026, "Africa/Lubumbashi", "FBM"],
  ["johannesburg-za", "Johannesburg", "Йоханнесбург", "South Africa", "ЮАР", "africa", -26.2041, 28.0473, "Africa/Johannesburg", "JNB"],
  ["lusaka-zm", "Lusaka", "Лусака", "Zambia", "Замбия", "africa", -15.3875, 28.3228, "Africa/Lusaka", "LUN"],
  ["alexandria-eg", "Alexandria", "Александрия", "Egypt", "Египет", "africa", 31.2001, 29.9187, "Africa/Cairo", "ALY"],
  ["kigali-rw", "Kigali", "Кигали", "Rwanda", "Руанда", "africa", -1.9441, 30.0619, "Africa/Kigali", "KGL"],
  ["durban-za", "Durban", "Дурбан", "South Africa", "ЮАР", "africa", -29.8587, 31.0218, "Africa/Johannesburg", "DUR"],
  ["harare-zw", "Harare", "Хараре", "Zimbabwe", "Зимбабве", "africa", -17.8252, 31.0335, "Africa/Harare", "HRE"],
  ["cairo-eg", "Cairo", "Каир", "Egypt", "Египет", "africa", 30.0444, 31.2357, "Africa/Cairo", "CAI"],
  ["maputo-mz", "Maputo", "Мапуту", "Mozambique", "Мозамбик", "africa", -25.9692, 32.5732, "Africa/Maputo", "MPM"],
  ["kampala-ug", "Kampala", "Кампала", "Uganda", "Уганда", "africa", 0.3476, 32.5825, "Africa/Kampala", "EBB"],
  ["nairobi-ke", "Nairobi", "Найроби", "Kenya", "Кения", "africa", -1.2921, 36.8219, "Africa/Nairobi", "NBO"],
  ["addis-ababa-et", "Addis Ababa", "Аддис-Абеба", "Ethiopia", "Эфиопия", "africa", 9.0320, 38.7469, "Africa/Addis_Ababa", "ADD"],
  ["dar-es-salaam-tz", "Dar es Salaam", "Дар-эс-Салам", "Tanzania", "Танзания", "africa", -6.7924, 39.2083, "Africa/Dar_es_Salaam", "DAR"],
  ["mombasa-ke", "Mombasa", "Момбаса", "Kenya", "Кения", "africa", -4.0435, 39.6682, "Africa/Nairobi", "MBA"],
  ["antananarivo-mg", "Antananarivo", "Антананариву", "Madagascar", "Мадагаскар", "africa", -18.8792, 47.5079, "Indian/Antananarivo", "TNR"],
  ["port-louis-mu", "Port Louis", "Порт-Луи", "Mauritius", "Маврикий", "africa", -20.1609, 57.5012, "Indian/Mauritius", "MRU"],

  // ── Oceania (17 cities) ────────────────────────────────────────────────────
  ["perth-au", "Perth", "Перт", "Australia", "Австралия", "oceania", -31.9505, 115.8605, "Australia/Perth", "PER"],
  ["darwin-au", "Darwin", "Дарвин", "Australia", "Австралия", "oceania", -12.4634, 130.8456, "Australia/Darwin", "DRW"],
  ["adelaide-au", "Adelaide", "Аделаида", "Australia", "Австралия", "oceania", -34.9285, 138.6007, "Australia/Adelaide", "ADL"],
  ["melbourne-au", "Melbourne", "Мельбурн", "Australia", "Австралия", "oceania", -37.8136, 144.9631, "Australia/Melbourne", "MEL"],
  ["cairns-au", "Cairns", "Кэрнс", "Australia", "Австралия", "oceania", -16.9186, 145.7781, "Australia/Brisbane", "CNS"],
  ["port-moresby-pg", "Port Moresby", "Порт-Морсби", "Papua New Guinea", "Папуа — Новая Гвинея", "oceania", -9.4438, 147.1803, "Pacific/Port_Moresby", "POM"],
  ["hobart-au", "Hobart", "Хобарт", "Australia", "Австралия", "oceania", -42.8821, 147.3272, "Australia/Hobart", "HBA"],
  ["canberra-au", "Canberra", "Канберра", "Australia", "Австралия", "oceania", -35.2809, 149.1300, "Australia/Sydney", "CBR"],
  ["sydney-au", "Sydney", "Сидней", "Australia", "Австралия", "oceania", -33.8688, 151.2093, "Australia/Sydney", "SYD"],
  ["brisbane-au", "Brisbane", "Брисбен", "Australia", "Австралия", "oceania", -27.4698, 153.0251, "Australia/Brisbane", "BNE"],
  ["noumea-nc", "Nouméa", "Нумеа", "New Caledonia", "Новая Каледония", "oceania", -22.2758, 166.4580, "Pacific/Noumea", "NOU"],
  ["christchurch-nz", "Christchurch", "Крайстчерч", "New Zealand", "Новая Зеландия", "oceania", -43.5321, 172.6362, "Pacific/Auckland", "CHC"],
  ["auckland-nz", "Auckland", "Окленд", "New Zealand", "Новая Зеландия", "oceania", -36.8485, 174.7633, "Pacific/Auckland", "AKL"],
  ["wellington-nz", "Wellington", "Веллингтон", "New Zealand", "Новая Зеландия", "oceania", -41.2865, 174.7762, "Pacific/Auckland", "WLG"],
  ["suva-fj", "Suva", "Сува", "Fiji", "Фиджи", "oceania", -18.1416, 178.4419, "Pacific/Fiji", "SUV"],
  ["apia-ws", "Apia", "Апиа", "Samoa", "Самоа", "oceania", -13.8333, -171.7518, "Pacific/Apia", "APW"],
  ["papeete-pf", "Papeete", "Папеэте", "French Polynesia", "Французская Полинезия", "oceania", -17.5516, -149.5585, "Pacific/Tahiti", "PPT"],
];

export const WORLD_CITIES: readonly WorldCity[] = Object.freeze(
  RAW_WORLD_CITIES.map(
    ([id, nameEn, nameRu, countryEn, countryRu, region, lat, lng, timezone, iata]) =>
      Object.freeze<WorldCity>({
        id,
        nameEn,
        nameRu,
        countryEn,
        countryRu,
        region,
        lat,
        lng,
        timezone,
        iata,
      }),
  ),
);

const WORLD_CITIES_BY_ID: ReadonlyMap<string, WorldCity> = new Map(
  WORLD_CITIES.map((city) => [city.id, city]),
);

function normalizeForSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[øØ]/g, "o")
    .replace(/[łŁ]/g, "l")
    .replace(/[đĐ]/g, "d")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function matchesWordStart(text: string, query: string): boolean {
  let idx = text.indexOf(query);
  while (idx !== -1) {
    if (idx === 0 || /[\s\-',./]/.test(text[idx - 1])) {
      return true;
    }
    idx = text.indexOf(query, idx + 1);
  }
  return false;
}

interface SearchIndexEntry {
  readonly city: WorldCity;
  readonly nameEn: string;
  readonly nameRu: string;
  readonly countryEn: string;
  readonly countryRu: string;
  readonly labelEn: string;
  readonly labelRu: string;
  readonly labelEnSpace: string;
  readonly labelRuSpace: string;
  readonly iata: string | null;
}

const SEARCH_INDEX: readonly SearchIndexEntry[] = WORLD_CITIES.map((city) => {
  const nameEn = normalizeForSearch(city.nameEn);
  const nameRu = normalizeForSearch(city.nameRu);
  const countryEn = normalizeForSearch(city.countryEn);
  const countryRu = normalizeForSearch(city.countryRu);
  return {
    city,
    nameEn,
    nameRu,
    countryEn,
    countryRu,
    labelEn: `${nameEn}, ${countryEn}`,
    labelRu: `${nameRu}, ${countryRu}`,
    labelEnSpace: `${nameEn} ${countryEn}`,
    labelRuSpace: `${nameRu} ${countryRu}`,
    iata: city.iata ? city.iata.toLowerCase() : null,
  };
});

/** Format a localized `"City, Country"` label. */
export function formatCityLabel(city: WorldCity, lang: "en" | "ru"): string {
  return lang === "ru"
    ? `${city.nameRu}, ${city.countryRu}`
    : `${city.nameEn}, ${city.countryEn}`;
}

/** Look up a catalog city by its unique slug ID. */
export function findWorldCityById(id: string): WorldCity | null {
  return WORLD_CITIES_BY_ID.get(id) ?? null;
}

/**
 * Search the curated catalog across English/Russian city names, country names,
 * `"City, Country"` labels, and 3-letter IATA codes with diacritic-insensitive
 * matching and relevance ranking.
 */
export function searchWorldCities(query: string, limit = 20): WorldCity[] {
  const normalizedQuery = normalizeForSearch(query);
  if (!normalizedQuery || limit <= 0) {
    return [];
  }

  const matches: Array<{ rank: number; city: WorldCity }> = [];

  for (const entry of SEARCH_INDEX) {
    let rank = -1;

    if (entry.nameEn === normalizedQuery || entry.nameRu === normalizedQuery) {
      rank = 0;
    } else if (
      entry.nameEn.startsWith(normalizedQuery) ||
      entry.nameRu.startsWith(normalizedQuery)
    ) {
      rank = 1;
    } else if (
      matchesWordStart(entry.nameEn, normalizedQuery) ||
      matchesWordStart(entry.nameRu, normalizedQuery)
    ) {
      rank = 2;
    } else if (
      entry.nameEn.includes(normalizedQuery) ||
      entry.nameRu.includes(normalizedQuery)
    ) {
      rank = 3;
    } else if (
      entry.countryEn.includes(normalizedQuery) ||
      entry.countryRu.includes(normalizedQuery) ||
      entry.labelEn.includes(normalizedQuery) ||
      entry.labelRu.includes(normalizedQuery) ||
      entry.labelEnSpace.includes(normalizedQuery) ||
      entry.labelRuSpace.includes(normalizedQuery) ||
      (entry.iata !== null &&
        (entry.iata === normalizedQuery ||
          (normalizedQuery.length >= 2 &&
            entry.iata.startsWith(normalizedQuery))))
    ) {
      rank = 4;
    }

    if (rank !== -1) {
      matches.push({ rank, city: entry.city });
    }
  }

  matches.sort((a, b) => {
    if (a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    const byName = a.city.nameEn.localeCompare(b.city.nameEn, "en");
    if (byName !== 0) {
      return byName;
    }
    return a.city.id.localeCompare(b.city.id, "en");
  });

  return matches.slice(0, limit).map((item) => item.city);
}

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const radLat1 = lat1 * DEG_TO_RAD;
  const radLat2 = lat2 * DEG_TO_RAD;

  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);
  const a =
    sinHalfLat * sinHalfLat +
    Math.cos(radLat1) * Math.cos(radLat2) * sinHalfLng * sinHalfLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Find the nearest catalog city to `(lat, lng)` within `maxKm` kilometers
 * using great-circle Haversine distance, or `null` if none is close enough.
 */
export function findNearestWorldCity(
  lat: number,
  lng: number,
  maxKm = 80,
): WorldCity | null {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(maxKm) ||
    maxKm < 0
  ) {
    return null;
  }

  let bestCity: WorldCity | null = null;
  let bestDistance = maxKm;

  for (const city of WORLD_CITIES) {
    const distance = haversineDistanceKm(lat, lng, city.lat, city.lng);
    if (distance <= bestDistance) {
      if (bestCity === null || distance < bestDistance) {
        bestDistance = distance;
        bestCity = city;
      }
    }
  }

  return bestCity;
}
