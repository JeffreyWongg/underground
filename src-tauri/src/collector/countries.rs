//! One position per country, for the bearing from the home city to a destination.
//! Generated from Natural Earth 1:110m Admin 0 Countries, version 5.1.1 (public domain,
//! naturalearthdata.com): ISO_A2_EH (else ISO_A2) and the label point (LABEL_Y, LABEL_X),
//! a spot inside the country chosen for its label. 175 countries; very small ones
//! (Singapore, Hong Kong, ...) aren't in that file, so their bearing is `null`.

/// (ISO 3166-1 alpha-2, latitude, longitude), sorted by code. Four decimals as in the source.
#[allow(clippy::excessive_precision)]
pub const POSITIONS: &[(&str, f32, f32)] = &[
    ("AE", 23.4663, 54.5473), // United Arab Emirates
    ("AF", 34.1643, 66.4966), // Afghanistan
    ("AL", 40.6549, 20.1138), // Albania
    ("AM", 40.4591, 44.8006), // Armenia
    ("AO", -12.1828, 17.9842), // Angola
    ("AQ", -79.8432, 35.8855), // Antarctica
    ("AR", -33.5012, -64.1733), // Argentina
    ("AT", 47.5189, 14.1305), // Austria
    ("AU", -24.1295, 134.0497), // Australia
    ("AZ", 40.4024, 47.2110), // Azerbaijan
    ("BA", 44.0911, 18.0684), // Bosnia and Herz.
    ("BD", 24.2150, 89.6850), // Bangladesh
    ("BE", 50.7854, 4.8004), // Belgium
    ("BF", 12.6730, -1.3639), // Burkina Faso
    ("BG", 42.5088, 25.1571), // Bulgaria
    ("BI", -3.3328, 29.9171), // Burundi
    ("BJ", 10.3248, 2.3520), // Benin
    ("BN", 4.4483, 114.5519), // Brunei
    ("BO", -16.6660, -64.5934), // Bolivia
    ("BR", -12.0987, -49.5594), // Brazil
    ("BS", 26.4018, -77.1467), // Bahamas
    ("BT", 27.5367, 90.0403), // Bhutan
    ("BW", -22.1026, 24.1792), // Botswana
    ("BY", 53.8219, 28.4177), // Belarus
    ("BZ", 17.2021, -88.7130), // Belize
    ("CA", 60.3243, -101.9107), // Canada
    ("CD", -1.8582, 23.4588), // Dem. Rep. Congo
    ("CF", 6.9897, 20.9069), // Central African Rep.
    ("CG", 0.1423, 15.9005), // Congo
    ("CH", 46.7191, 7.4640), // Switzerland
    ("CI", 7.4914, -5.5686), // Côte d'Ivoire
    ("CL", -38.1518, -72.3189), // Chile
    ("CM", 4.5850, 12.4735), // Cameroon
    ("CN", 32.4982, 106.3373), // China
    ("CO", 3.3731, -73.1743), // Colombia
    ("CR", 10.0651, -84.0779), // Costa Rica
    ("CU", 21.3340, -77.9759), // Cuba
    ("CY", 34.9133, 33.0842), // Cyprus
    ("CZ", 49.8824, 15.3776), // Czechia
    ("DE", 50.9617, 9.6783), // Germany
    ("DJ", 11.9763, 42.4988), // Djibouti
    ("DK", 55.9670, 9.0182), // Denmark
    ("DO", 19.1041, -70.6540), // Dominican Rep.
    ("DZ", 27.3974, 2.8082), // Algeria
    ("EC", -1.2591, -78.1884), // Ecuador
    ("EE", 58.7249, 25.8671), // Estonia
    ("EG", 26.1862, 29.4458), // Egypt
    ("EH", 23.9676, -12.6303), // W. Sahara
    ("ER", 15.7874, 38.2856), // Eritrea
    ("ES", 40.0910, -3.4647), // Spain
    ("ET", 8.0328, 39.0886), // Ethiopia
    ("FI", 63.2524, 27.2764), // Finland
    ("FJ", -17.8261, 177.9754), // Fiji
    ("FK", -51.6089, -58.7386), // Falkland Is.
    ("FR", 46.6961, 2.5523), // France
    ("GA", -0.4377, 11.8359), // Gabon
    ("GB", 54.4027, -2.1163), // United Kingdom
    ("GE", 41.8701, 43.7357), // Georgia
    ("GH", 7.7176, -1.0369), // Ghana
    ("GL", 74.3194, -39.3353), // Greenland
    ("GM", 13.6417, -14.9983), // Gambia
    ("GN", 10.6185, -10.0164), // Guinea
    ("GQ", 2.3330, 8.9902), // Eq. Guinea
    ("GR", 39.4928, 21.7257), // Greece
    ("GT", 14.9821, -90.4971), // Guatemala
    ("GW", 12.1637, -14.5241), // Guinea-Bissau
    ("GY", 5.1243, -58.9426), // Guyana
    ("HN", 14.7948, -86.8876), // Honduras
    ("HR", 45.8058, 16.3724), // Croatia
    ("HT", 19.2638, -72.2241), // Haiti
    ("HU", 47.0868, 19.4479), // Hungary
    ("ID", -0.9544, 101.8929), // Indonesia
    ("IE", 53.0787, -7.7986), // Ireland
    ("IL", 30.9111, 34.8479), // Israel
    ("IN", 22.6869, 79.3581), // India
    ("IQ", 33.0940, 43.2618), // Iraq
    ("IR", 32.1662, 54.9315), // Iran
    ("IS", 64.7793, -18.6737), // Iceland
    ("IT", 44.7325, 11.0769), // Italy
    ("JM", 18.1371, -77.3188), // Jamaica
    ("JO", 30.8050, 36.3760), // Jordan
    ("JP", 36.1425, 138.4422), // Japan
    ("KE", 0.5490, 37.9076), // Kenya
    ("KG", 41.6685, 74.5326), // Kyrgyzstan
    ("KH", 12.6476, 104.5049), // Cambodia
    ("KP", 39.8853, 126.4445), // North Korea
    ("KR", 36.3849, 128.1295), // South Korea
    ("KW", 29.4136, 47.3140), // Kuwait
    ("KZ", 49.0541, 68.6855), // Kazakhstan
    ("LA", 19.4318, 102.5339), // Laos
    ("LB", 34.1334, 35.9929), // Lebanon
    ("LK", 7.5811, 80.7048), // Sri Lanka
    ("LR", 6.4472, -9.4604), // Liberia
    ("LS", -29.4802, 28.2466), // Lesotho
    ("LT", 55.1037, 24.0899), // Lithuania
    ("LU", 49.7337, 6.0776), // Luxembourg
    ("LV", 57.0669, 25.4587), // Latvia
    ("LY", 26.6389, 18.0110), // Libya
    ("MA", 31.6507, -7.1873), // Morocco
    ("MD", 47.4350, 28.4879), // Moldova
    ("ME", 42.8031, 19.1437), // Montenegro
    ("MG", -18.6283, 46.7042), // Madagascar
    ("MK", 41.5582, 21.5558), // North Macedonia
    ("ML", 18.6927, -2.0385), // Mali
    ("MM", 21.5739, 95.8045), // Myanmar
    ("MN", 45.9975, 104.1504), // Mongolia
    ("MR", 19.5871, -9.7403), // Mauritania
    ("MW", -13.3867, 33.6081), // Malawi
    ("MX", 23.9200, -102.2894), // Mexico
    ("MY", 2.5287, 113.8371), // Malaysia
    ("MZ", -13.9432, 37.8379), // Mozambique
    ("NA", -20.5753, 17.1082), // Namibia
    ("NC", -21.0647, 165.0840), // New Caledonia
    ("NE", 17.4462, 9.5044), // Niger
    ("NG", 9.4398, 7.5032), // Nigeria
    ("NI", 12.6707, -85.0693), // Nicaragua
    ("NL", 52.4222, 5.6114), // Netherlands
    ("NO", 61.3571, 9.6800), // Norway
    ("NP", 28.2979, 83.6399), // Nepal
    ("NZ", -39.7590, 172.7870), // New Zealand
    ("OM", 22.1204, 57.3366), // Oman
    ("PA", 8.7220, -80.3521), // Panama
    ("PE", -12.9767, -72.9002), // Peru
    ("PG", -5.6953, 143.9102), // Papua New Guinea
    ("PH", 11.1980, 122.4650), // Philippines
    ("PK", 29.3284, 68.5456), // Pakistan
    ("PL", 51.9903, 19.4905), // Poland
    ("PR", 18.2347, -66.4811), // Puerto Rico
    ("PS", 32.0474, 35.2913), // Palestine
    ("PT", 39.6067, -8.2718), // Portugal
    ("PY", -21.6745, -60.1464), // Paraguay
    ("QA", 25.2374, 51.1435), // Qatar
    ("RO", 45.7332, 24.9726), // Romania
    ("RS", 44.1899, 20.7880), // Serbia
    ("RU", 58.2494, 44.6865), // Russia
    ("RW", -1.8972, 30.1039), // Rwanda
    ("SA", 23.8069, 44.6996), // Saudi Arabia
    ("SB", -8.0295, 159.1705), // Solomon Is.
    ("SD", 16.3307, 29.2607), // Sudan
    ("SE", 65.8592, 19.0171), // Sweden
    ("SI", 46.0608, 14.9153), // Slovenia
    ("SK", 48.7340, 19.0499), // Slovakia
    ("SL", 8.6174, -11.7637), // Sierra Leone
    ("SN", 15.1381, -14.7786), // Senegal
    ("SO", 3.5689, 45.1924), // Somalia
    ("SR", 4.1440, -55.9109), // Suriname
    ("SS", 7.2305, 30.3902), // S. Sudan
    ("SV", 13.6854, -88.8901), // El Salvador
    ("SY", 35.0066, 38.2778), // Syria
    ("SZ", -26.5337, 31.4673), // eSwatini
    ("TD", 15.1430, 18.6450), // Chad
    ("TF", -49.3037, 69.1221), // Fr. S. Antarctic Lands
    ("TG", 8.8072, 1.0581), // Togo
    ("TH", 15.4597, 101.0732), // Thailand
    ("TJ", 38.1998, 72.5873), // Tajikistan
    ("TL", -8.8037, 125.8547), // Timor-Leste
    ("TM", 39.8552, 58.6766), // Turkmenistan
    ("TN", 33.6873, 9.0079), // Tunisia
    ("TR", 39.3454, 34.5083), // Turkey
    ("TT", 10.9989, -60.9184), // Trinidad and Tobago
    ("TW", 23.6524, 120.8682), // Taiwan
    ("TZ", -6.0519, 34.9592), // Tanzania
    ("UA", 49.7247, 32.1409), // Ukraine
    ("UG", 1.9726, 32.9486), // Uganda
    ("US", 39.5385, -97.4826), // United States of America
    ("UY", -32.9611, -55.9669), // Uruguay
    ("UZ", 41.6936, 64.0054), // Uzbekistan
    ("VE", 7.1825, -64.5994), // Venezuela
    ("VN", 21.7154, 105.3873), // Vietnam
    ("VU", -15.3715, 166.9088), // Vanuatu
    ("XK", 42.5936, 20.8607), // Kosovo
    ("YE", 15.3282, 45.8744), // Yemen
    ("ZA", -29.7088, 23.6657), // South Africa
    ("ZM", -14.6608, 26.3953), // Zambia
    ("ZW", -18.9116, 29.9254), // Zimbabwe
];

pub fn position(country_code: &str) -> Option<(f32, f32)> {
    POSITIONS.binary_search_by(|(c, _, _)| c.cmp(&country_code)).ok().map(|i| (POSITIONS[i].1, POSITIONS[i].2))
}
