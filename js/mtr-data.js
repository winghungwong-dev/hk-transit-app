// Complete Hong Kong MTR Lines & Stations (with WGS84 coordinates for 1km nearby search)
// Endpoint: https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line={LINE}&sta={STA}

export const MTR_STATIONS = {
  // Airport Express & Tung Chung Line
  HOK: { zh: '香港', en: 'Hong Kong', lat: 22.2850, lng: 114.1581 },
  KOW: { zh: '九龍', en: 'Kowloon', lat: 22.3049, lng: 114.1615 },
  OLY: { zh: '奧運', en: 'Olympic', lat: 22.3178, lng: 114.1602 },
  NAC: { zh: '南昌', en: 'Nam Cheong', lat: 22.3269, lng: 114.1534 },
  LAK: { zh: '荔景', en: 'Lai King', lat: 22.3484, lng: 114.1261 },
  TSY: { zh: '青衣', en: 'Tsing Yi', lat: 22.3585, lng: 114.1070 },
  SUN: { zh: '欣澳', en: 'Sunny Bay', lat: 22.3316, lng: 114.0289 },
  TUC: { zh: '東涌', en: 'Tung Chung', lat: 22.2892, lng: 113.9416 },
  AIR: { zh: '機場', en: 'Airport', lat: 22.3159, lng: 113.9367 },
  AWE: { zh: '博覽館', en: 'AsiaWorld-Expo', lat: 22.3215, lng: 113.9412 },
  DIS: { zh: '迪士尼', en: 'Disneyland Resort', lat: 22.3156, lng: 114.0450 },

  // Tsuen Wan Line
  CEN: { zh: '中環', en: 'Central', lat: 22.2819, lng: 114.1581 },
  ADM: { zh: '金鐘', en: 'Admiralty', lat: 22.2790, lng: 114.1646 },
  TST: { zh: '尖沙咀', en: 'Tsim Sha Tsui', lat: 22.2974, lng: 114.1722 },
  JOR: { zh: '佐敦', en: 'Jordan', lat: 22.3049, lng: 114.1717 },
  YMT: { zh: '油麻地', en: 'Yau Ma Tei', lat: 22.3130, lng: 114.1707 },
  MOK: { zh: '旺角', en: 'Mong Kok', lat: 22.3193, lng: 114.1694 },
  PRP: { zh: '太子', en: 'Prince Edward', lat: 22.3245, lng: 114.1683 },
  SSP: { zh: '深水埗', en: 'Sham Shui Po', lat: 22.3307, lng: 114.1622 },
  CSW: { zh: '長沙灣', en: 'Cheung Sha Wan', lat: 22.3354, lng: 114.1563 },
  LCK: { zh: '荔枝角', en: 'Lai Chi Kok', lat: 22.3372, lng: 114.1483 },
  MEF: { zh: '美孚', en: 'Mei Foo', lat: 22.3380, lng: 114.1376 },
  KWF: { zh: '葵芳', en: 'Kwai Fong', lat: 22.3570, lng: 114.1279 },
  KWH: { zh: '葵興', en: 'Kwai Hing', lat: 22.3632, lng: 114.1312 },
  TWH: { zh: '大窩口', en: 'Tai Wo Hau', lat: 22.3708, lng: 114.1251 },
  TSW: { zh: '荃灣', en: 'Tsuen Wan', lat: 22.3736, lng: 114.1178 },

  // Kwun Tong Line
  WHA: { zh: '黃埔', en: 'Whampoa', lat: 22.3051, lng: 114.1897 },
  HOM: { zh: '何文田', en: 'Ho Man Tin', lat: 22.3093, lng: 114.1827 },
  SKM: { zh: '石硤尾', en: 'Shek Kip Mei', lat: 22.3319, lng: 114.1686 },
  KOT: { zh: '九龍塘', en: 'Kowloon Tong', lat: 22.3369, lng: 114.1761 },
  LOF: { zh: '樂富', en: 'Lok Fu', lat: 22.3381, lng: 114.1872 },
  WTS: { zh: '黃大仙', en: 'Wong Tai Sin', lat: 22.3418, lng: 114.1939 },
  DIH: { zh: '鑽石山', en: 'Diamond Hill', lat: 22.3401, lng: 114.2016 },
  CHH: { zh: '彩虹', en: 'Choi Hung', lat: 22.3349, lng: 114.2089 },
  KOB: { zh: '九龍灣', en: 'Kowloon Bay', lat: 22.3235, lng: 114.2141 },
  NTK: { zh: '牛頭角', en: 'Ngau Tau Kok', lat: 22.3156, lng: 114.2191 },
  KWT: { zh: '觀塘', en: 'Kwun Tong', lat: 22.3122, lng: 114.2264 },
  LAT: { zh: '藍田', en: 'Lam Tin', lat: 22.3067, lng: 114.2331 },
  YAT: { zh: '油塘', en: 'Yau Tong', lat: 22.2977, lng: 114.2373 },
  TIK: { zh: '調景嶺', en: 'Tiu Keng Leng', lat: 22.3043, lng: 114.2525 },

  // Island Line
  KET: { zh: '堅尼地城', en: 'Kennedy Town', lat: 22.2812, lng: 114.1289 },
  HKU: { zh: '香港大學', en: 'HKU', lat: 22.2840, lng: 114.1356 },
  SYP: { zh: '西營盤', en: 'Sai Ying Pun', lat: 22.2858, lng: 114.1427 },
  SHW: { zh: '上環', en: 'Sheung Wan', lat: 22.2869, lng: 114.1518 },
  WAC: { zh: '灣仔', en: 'Wan Chai', lat: 22.2775, lng: 114.1731 },
  CAB: { zh: '銅鑼灣', en: 'Causeway Bay', lat: 22.2803, lng: 114.1850 },
  TIH: { zh: '天后', en: 'Tin Hau', lat: 22.2827, lng: 114.1918 },
  FOH: { zh: '炮台山', en: 'Fortress Hill', lat: 22.2882, lng: 114.1937 },
  NOP: { zh: '北角', en: 'North Point', lat: 22.2912, lng: 114.2008 },
  QUB: { zh: '鰂魚涌', en: 'Quarry Bay', lat: 22.2879, lng: 114.2096 },
  TAK: { zh: '太古', en: 'Tai Koo', lat: 22.2847, lng: 114.2165 },
  SWH: { zh: '西灣河', en: 'Sai Wan Ho', lat: 22.2821, lng: 114.2220 },
  SKW: { zh: '筲箕灣', en: 'Shau Kei Wan', lat: 22.2791, lng: 114.2292 },
  HFC: { zh: '杏花邨', en: 'Heng Fa Chuen', lat: 22.2768, lng: 114.2397 },
  CHW: { zh: '柴灣', en: 'Chai Wan', lat: 22.2644, lng: 114.2371 },

  // Tseung Kwan O Line
  TKO: { zh: '將軍澳', en: 'Tseung Kwan O', lat: 22.3075, lng: 114.2600 },
  HAH: { zh: '坑口', en: 'Hang Hau', lat: 22.3157, lng: 114.2644 },
  POA: { zh: '寶琳', en: 'Po Lam', lat: 22.3225, lng: 114.2581 },
  LHP: { zh: '康城', en: 'LOHAS Park', lat: 22.2957, lng: 114.2688 },

  // Tuen Ma Line
  WKS: { zh: '烏溪沙', en: 'Wu Kai Sha', lat: 22.4290, lng: 114.2437 },
  MOS: { zh: '馬鞍山', en: 'Ma On Shan', lat: 22.4247, lng: 114.2316 },
  HEO: { zh: '恆安', en: 'Heng On', lat: 22.4177, lng: 114.2259 },
  TSH: { zh: '大水坑', en: 'Tai Shui Hang', lat: 22.4088, lng: 114.2231 },
  SHM: { zh: '石門', en: 'Shek Mun', lat: 22.3879, lng: 114.2084 },
  CIO: { zh: '第一城', en: 'City One', lat: 22.3827, lng: 114.2036 },
  STW: { zh: '沙田圍', en: 'Sha Tin Wai', lat: 22.3771, lng: 114.1949 },
  CKT: { zh: '車公廟', en: 'Che Kung Temple', lat: 22.3748, lng: 114.1862 },
  TAW: { zh: '大圍', en: 'Tai Wai', lat: 22.3730, lng: 114.1786 },
  HIK: { zh: '顯徑', en: 'Hin Keng', lat: 22.3645, lng: 114.1709 },
  KAT: { zh: '啟德', en: 'Kai Tak', lat: 22.3304, lng: 114.1995 },
  SUW: { zh: '宋皇臺', en: 'Sung Wong Toi', lat: 22.3257, lng: 114.1912 },
  TKW: { zh: '土瓜灣', en: 'To Kwa Wan', lat: 22.3173, lng: 114.1873 },
  HUH: { zh: '紅磡', en: 'Hung Hom', lat: 22.3029, lng: 114.1816 },
  ETS: { zh: '尖東', en: 'East Tsim Sha Tsui', lat: 22.2956, lng: 114.1753 },
  AUS: { zh: '柯士甸', en: 'Austin', lat: 22.3049, lng: 114.1665 },
  TWW: { zh: '荃灣西', en: 'Tsuen Wan West', lat: 22.3687, lng: 114.1097 },
  KSR: { zh: '錦上路', en: 'Kam Sheung Road', lat: 22.4348, lng: 114.0634 },
  YUL: { zh: '元朗', en: 'Yuen Long', lat: 22.4461, lng: 114.0352 },
  LOP: { zh: '朗屏', en: 'Long Ping', lat: 22.4478, lng: 114.0253 },
  TIS: { zh: '天水圍', en: 'Tin Shui Wai', lat: 22.4481, lng: 114.0046 },
  SIH: { zh: '兆康', en: 'Siu Hong', lat: 22.4119, lng: 113.9788 },
  TUM: { zh: '屯門', en: 'Tuen Mun', lat: 22.3953, lng: 113.9731 },

  // East Rail Line
  EXC: { zh: '會展', en: 'Exhibition Centre', lat: 22.2817, lng: 114.1751 },
  MKK: { zh: '旺角東', en: 'Mong Kok East', lat: 22.3222, lng: 114.1728 },
  SHT: { zh: '沙田', en: 'Sha Tin', lat: 22.3826, lng: 114.1873 },
  FOO: { zh: '火炭', en: 'Fo Tan', lat: 22.3953, lng: 114.1983 },
  RAC: { zh: '馬場', en: 'Racecourse', lat: 22.4005, lng: 114.2028 },
  UNI: { zh: '大學', en: 'University', lat: 22.4133, lng: 114.2102 },
  TAP: { zh: '大埔墟', en: 'Tai Po Market', lat: 22.4446, lng: 114.1704 },
  TWO: { zh: '太和', en: 'Tai Wo', lat: 22.4511, lng: 114.1612 },
  FAN: { zh: '粉嶺', en: 'Fanling', lat: 22.4922, lng: 114.1387 },
  SHS: { zh: '上水', en: 'Sheung Shui', lat: 22.5011, lng: 114.1280 },
  LOW: { zh: '羅湖', en: 'Lo Wu', lat: 22.5283, lng: 114.1133 },
  LMC: { zh: '落馬洲', en: 'Lok Ma Chau', lat: 22.5146, lng: 114.0658 },

  // South Island Line
  OCP: { zh: '海洋公園', en: 'Ocean Park', lat: 22.2487, lng: 114.1743 },
  WCH: { zh: '黃竹坑', en: 'Wong Chuk Hang', lat: 22.2481, lng: 114.1682 },
  LET: { zh: '利東', en: 'Lei Tung', lat: 22.2423, lng: 114.1560 },
  SOH: { zh: '海怡半島', en: 'South Horizons', lat: 22.2425, lng: 114.1492 },
};

export const MTR_LINES = [
  {
    code: 'TWL',
    nameZh: '荃灣綫',
    nameEn: 'Tsuen Wan Line',
    color: '#E2231A',
    upLabel: '往 荃灣',
    downLabel: '往 中環',
    stations: ['CEN', 'ADM', 'TST', 'JOR', 'YMT', 'MOK', 'PRP', 'SSP', 'CSW', 'LCK', 'MEF', 'LAK', 'KWF', 'KWH', 'TWH', 'TSW'],
  },
  {
    code: 'KTL',
    nameZh: '觀塘綫',
    nameEn: 'Kwun Tong Line',
    color: '#00AB4E',
    upLabel: '往 調景嶺',
    downLabel: '往 黃埔',
    stations: ['WHA', 'HOM', 'YMT', 'MOK', 'PRP', 'SKM', 'KOT', 'LOF', 'WTS', 'DIH', 'CHH', 'KOB', 'NTK', 'KWT', 'LAT', 'YAT', 'TIK'],
  },
  {
    code: 'ISL',
    nameZh: '港島綫',
    nameEn: 'Island Line',
    color: '#0071CE',
    upLabel: '往 柴灣',
    downLabel: '往 堅尼地城',
    stations: ['KET', 'HKU', 'SYP', 'SHW', 'CEN', 'ADM', 'WAC', 'CAB', 'TIH', 'FOH', 'NOP', 'QUB', 'TAK', 'SWH', 'SKW', 'HFC', 'CHW'],
  },
  {
    code: 'TKL',
    nameZh: '將軍澳綫',
    nameEn: 'Tseung Kwan O Line',
    color: '#7D499D',
    upLabel: '往 寶琳 / 康城',
    downLabel: '往 北角',
    stations: ['NOP', 'QUB', 'YAT', 'TIK', 'TKO', 'HAH', 'POA', 'LHP'],
  },
  {
    code: 'TML',
    nameZh: '屯馬綫',
    nameEn: 'Tuen Ma Line',
    color: '#9A3820',
    upLabel: '往 屯門',
    downLabel: '往 烏溪沙',
    stations: ['WKS', 'MOS', 'HEO', 'TSH', 'SHM', 'CIO', 'STW', 'CKT', 'TAW', 'HIK', 'DIH', 'KAT', 'SUW', 'TKW', 'HOM', 'HUH', 'ETS', 'AUS', 'NAC', 'MEF', 'TWW', 'KSR', 'YUL', 'LOP', 'TIS', 'SIH', 'TUM'],
  },
  {
    code: 'EAL',
    nameZh: '東鐵綫',
    nameEn: 'East Rail Line',
    color: '#53B7E8',
    upLabel: '往 羅湖 / 落馬洲',
    downLabel: '往 金鐘',
    stations: ['ADM', 'EXC', 'HUH', 'MKK', 'KOT', 'TAW', 'SHT', 'FOO', 'RAC', 'UNI', 'TAP', 'TWO', 'FAN', 'SHS', 'LOW', 'LMC'],
  },
  {
    code: 'TCL',
    nameZh: '東涌綫',
    nameEn: 'Tung Chung Line',
    color: '#F38B00',
    upLabel: '往 東涌',
    downLabel: '往 香港',
    stations: ['HOK', 'KOW', 'OLY', 'NAC', 'LAK', 'TSY', 'SUN', 'TUC'],
  },
  {
    code: 'SIL',
    nameZh: '南港島綫',
    nameEn: 'South Island Line',
    color: '#B6BD00',
    upLabel: '往 海怡半島',
    downLabel: '往 金鐘',
    stations: ['ADM', 'OCP', 'WCH', 'LET', 'SOH'],
  },
  {
    code: 'AEL',
    nameZh: '機場快綫',
    nameEn: 'Airport Express',
    color: '#007078',
    upLabel: '往 機場 / 博覽館',
    downLabel: '往 香港',
    stations: ['HOK', 'KOW', 'TSY', 'AIR', 'AWE'],
  },
  {
    code: 'DRL',
    nameZh: '迪士尼綫',
    nameEn: 'Disneyland Resort Line',
    color: '#F173AC',
    upLabel: '往 迪士尼',
    downLabel: '往 欣澳',
    stations: ['SUN', 'DIS'],
  },
];

export const MTR_LINE_MAP = Object.fromEntries(MTR_LINES.map((l) => [l.code, l]));

// Map station code -> array of MTR line codes passing through it
export const MTR_STATION_LINES = {};
for (const line of MTR_LINES) {
  for (const sta of line.stations) {
    if (!MTR_STATION_LINES[sta]) MTR_STATION_LINES[sta] = [];
    MTR_STATION_LINES[sta].push(line.code);
  }
}

export function getStationName(code) {
  return MTR_STATIONS[code]?.zh || code;
}

export function getStationEn(code) {
  return MTR_STATIONS[code]?.en || code;
}
