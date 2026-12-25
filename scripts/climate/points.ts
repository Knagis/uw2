// What the weather is like in the world, for the option `detailed_land` (decomp repo, docs/port/snow.md): the usual temperature of January and July at some 470 places.
// scripts/gen-climate.ts makes the chart from it that the game uses. After a change: `npm run gen`, `npm test -- test/snow.test.ts`, and look at the world with `node scripts/snow-map.ts`.
//
// A line has the latitude and longitude **that the place has in the game** (its map isn't quite the world's), January, July, and a name. South and west are negative. Mountains are not part of
// it: at them the game takes off up to 12 degrees (sea/snow.ts), so a town below mountains has the temperature here that it would have without them.
//
// The temperatures are those of today, but for some places where they are made to give the winter that the plan wants, marked with *: light snow for some weeks around the northern
// Mediterranean, also where it really lies for days at most (for more variety); the winters around the Baltic Sea, in Norway and Iceland one or two degrees colder, so that snow
// lies there as long as in the approved trial; the north of Greenland, Ellesmere Island and Svalbard frozen in summer, too, because the
// game's own ice begins there.

/** All 130 ports, in the order of their numbers. */
const PORTS = `
39.6   -9.8   11.5  23    Lisbon
37.6   -6.2   11    28    Seville
41.5   28.8    0.3  24    Istanbul *
41.8    2.5    9.5  24    Barcelona
37.1    3.5   12    26    Algiers
37.6   10.5   12    28    Tunis
39.9   -0.2   11.5  26    Valencia
44.1    5.5    8    24.5  Marseille
44.9    8.5    9    24.5  Genoa
43.8   10.2   -0.7  24    Pisa *
41.0   13.5    0.8  25    Naples *
37.1   15.2   11    27    Syracuse
39.6    2.8   10.5  25    Palma
45.2   13.2   -1.4  24    Venice *
42.4   18.2    0.4  25    Ragusa *
35.6   25.2    0.8  26    Candia *
38.5   24.2   -0.8  28    Athens *
41.5   22.8    3.0  27    Salonika *
31.4   29.8   14    27    Alexandria
32.3   35.2   13    27    Jaffa
33.4   35.5   14    27    Beirut
35.6   33.2   11    29    Nicosia
32.8   13.2   13    27    Tripoli
45.5   34.5   -0.8  24    Kaffa
47.4   38.5   -3.5  24    Azov
41.5   39.8    4    23    Trebizond *
35.9   -5.8   12    25    Ceuta
45.8   -1.5    6.5  21    Bordeaux
48.3   -2.2    6    20    Nantes
53.1    0.2    5    18.5  London
52.8   -3.2    5    17    Bristol
54.5   -7.2    5    15.5  Dublin
53.6    5.8    3.8  18.5  Antwerp
55.0    6.2    3.5  18    Amsterdam
57.5   12.5    0.5  18    Copenhagen
55.6   10.2    0.6  18    Hamburg
63.2   10.5   -3.5  17    Oslo
62.3   19.2   -5.8  18    Stockholm *
55.9   10.8    0.4  18    Lubeck
56.1   18.2   -0.8  18.5  Danzig
59.2   23.8   -6.4  18    Riga *
62.9    5.2   -1.5  15.5  Bergen *
7.3   -72.5   26    27    Caracas
6.7   -81.2   27    28    Cartagena
19.4  -87.2   22    28    Havana
7.9   -69.5   27    28    Margarita
5.6   -85.2   27    28    Panama
6.2   -85.5   27    27    Porto Velho
14.0  -74.2   25    28    Santo Domingo
15.2 -100.5   22    28    Veracruz
13.8  -81.8   26    28    Jamaica
10.7  -95.2   22    23    Guatemala
-11.5  -45.8   28    25    Pernambuco
-25.8  -50.8   27    21    Rio de Janeiro
7.0  -77.5   28    29    Maracaibo
16.0  -81.2   25    28    Santiago
-0.3  -57.2   26    26    Cayenne
33.4  -17.5   16    22    Madeira
28.4  -17.5   18    24    Santa Cruz
6.2   -2.8   28    26    San Jorge
13.2  -17.2   25    27    Bissau
-9.0   12.5   26    21    Luanda
20.5  -18.2   20    26    Argin
14.3  -17.8   23    27    Bathurst
15.4   -4.2   21    33    Timbuktu
6.5   -5.2   27    25    Abidjan
-17.1   34.8   28    21    Sofala
-3.1   39.8   28    25    Malindi
3.6   45.8   27    26    Mogadishu
-4.2   39.2   28    25    Mombasa
-13.2   40.2   28    23    Mozambique
-15.2   36.8   28    21    Quelimane
14.0   46.5   25    33    Aden
26.7   56.8   18    34    Hormuz
15.7   41.2   26    35    Massawa
29.8   32.8   14    28    Cairo
30.0   48.5   12    37    Basra
21.3   39.5   24    36    Mecca
25.5   52.8   18    36    Quatar
26.7   53.8   17    34    Shiraz
24.7   58.8   21    33    Muscat
25.5   66.2   19    30    Diu
10.9   75.5   27    26    Cochin
9.0   80.2   26    28    Ceylon
-1.7  125.8   27    26    Amboa
14.6   73.8   26    27    Goa
4.8  101.2   27    27    Malacca
2.5  125.8   27    27    Ternate
-2.8  128.2   27    26    Banda
-6.2  125.8   28    26    Dili
5.1   96.8   26    27    Pasei
-3.6  106.8   27    27    Sunda
12.4   74.8   27    26    Calicut
1.7  105.2   27    28    Bankao
26.1  119.2   13    29    Zeiton
23.3  113.8   15    29    Macao
22.2  105.5   17    29    Hanoi
35.4  110.2    0.3  27    Changan
35.1  136.2    5.5  28    Sakai
33.4  129.5    7    28    Nagasaki
60.4  -19.2   -7    11    Hekla *
73.8   16.5   -3    16.5  Narvik
-30.9   17.8   21    12.5  Cape Town
46.0   18.8    0.6  23    Belgrade
-16.6   48.8   27    21    Tamatave
81.4   81.2  -25     5    Dikson
39.3  122.2   -4    24    Lushun
-10.7  125.5   28    25    Leveque
8.7  126.2   27    28    Mindanao
78.9  129.5  -31     8    Tiksi
42.9  140.2   -3    21    Ezo
-34.2  141.5   20    10    Geelong
14.3  143.2   26    28    Guam
-6.5  145.2   28    26    Moresby
61.8  163.5  -14    12    Korf
-36.5  171.8   18     9    Wanganui
-13.8  176.8   27    24    Suva
67.9 -166.2  -15    11    Nome
19.9 -156.5   22    25    Naalehu
-12.9 -154.2   27    25    Tahiti
57.8 -138.2   -1    14    Juneau
72.7 -124.5  -28    10    Coppermine
26.9 -120.8   13    19    Santa Barbara
55.9  -94.8  -26    13    Churchill
-11.8  -84.2   23    17    Callao
-35.4  -79.2   18    11.5  Valparaiso
-19.4  -78.2   22    16    Mollendo
37.6  -72.2   -1    21.5  Cape Cod
-37.3  -63.8   23    11    Montevideo
63.2  -39.8   -9     7    Forel
`;

/** Places between them, so that the chart follows coasts and continents. */
const OTHERS = `
48.5   -4.5    6.5  17    Brittany
49      2      4.5  20    Paris
44.5    2      6    22    Toulouse
46.5    4.8    4    21.5  Lyon
50.5   -5      7    16    Cornwall
54.5   -1      4.2  16.5  York
57     -4      3.8  14.5  Edinburgh
60.5   -5      3.8  13.5  Hebrides
53     -9.8    6.5  15.5  Galway
41     -4      6.5  25.5  Madrid
42.3   -8.5    9    20    Galicia
42.5   -4      4.5  20    Burgos
50.5    7      2.6  19    Cologne
50      9.5    1.4  19.5  Frankfurt
47.5    7.5    1.5  19    Bern
48     11.5   -0.5  18.5  Munich
50     14.5   -0.8  19    Prague
48     16.5    0.2  21    Vienna
53.5   13.5    0.5  19    Berlin
52     21     -1.8  19.5  Warsaw
50     20     -2    19    Cracow
47.5   19.5    0    22    Budapest
44.5   26     -1    24    Bucharest
43     23.5    0    22    Sofia
47     31     -1.5  23.5  Odessa
50.5   30.5   -4    21    Kiev
56     37.5   -7    19    Moscow
61.5   30.5   -8    19    Saint Petersburg *
55     25.5   -4.5  18.5  Vilnius
57     21     -2    18    Koenigsberg
61     25     -6    17.5  Reval *
62.5   25     -6.5  17.5  Helsinki *
65     22     -8    16.5  Vaasa *
67.5   25.5   -9.5  16.5  Oulu
68     22.5  -10    16    Lulea
64.5   17.5   -8.5  16    Sundsvall *
59     12.5   -2.5  17.5  Gothenburg *
58.5   14.5   -2.5  17.5  Kalmar *
58.5    9.5    0.5  17    Jutland
61      8     -1    16    Kristiansand *
66     10     -1.5  14.5  Trondheim *
70     13.5   -2    13.5  Bodo *
75     19     -2    16    Tromso
72     19     -8    17.5  Kiruna
68     16     -7    17    Lapland
77.5   25     -5    11    North Cape
75     33    -10    12.5  Murmansk
70     40    -12.5  16.5  Archangel
72     45    -12    11    Kanin
80     55    -15     6    Novaya Zemlya
83     62    -17     3.5  Cape Zhelaniya
85.5   17.5  -14    -4    Svalbard *
83.5   18    -11     1    Svalbard, south
45.8    9.5    3    24    Milan
44.6   11.6    2.6  24.5  Bologna
42.5   12.3    2.5  25    Rome *
41.3   16.5    3.5  25    Bari
39     16.3    7    25    Calabria
38     13.5   11    26    Palermo
40      9      9    24.5  Sardinia
42.3    9      7.5  23    Corsica
44     15.8    2    23    Spalato
41     20      3    24    Albania
37.3   22      3    27    Peloponnese
38.6   27.3    5.5  28    Smyrna
36.3   28     11    27    Rhodes
35.3   23.8    1.4  26    Crete, west *
35.4   26.2    1.4  26    Crete, east *
37     31     10    28    Adalia
37     35     10    28    Adana
38     32.5    1.5  23    Konya
40     33      1    23    Ankara
40     37     -1    20    Sivas
40     41     -5    20    Erzurum
41.7   36      4    23    Samsun
42     45      2.5  25    Tiflis
43.5   40.5    5    23.5  Abkhazia
45     40     -1    24    Kuban
40.5   50      4.5  27    Baku
46     48     -5    25    Astrakhan
49     44     -6    24    Tsaritsyn
36     37      7    29    Aleppo
33     44     10    35    Baghdad
38     46     -0.5  26    Tabriz
36     51      5    31    Tehran
33     52      4.5  30    Isfahan
30     57     10    31    Kerman
33     -5     11    27    Fez
31    -10     14    21    Agadir
35.5    6     10    27    Constantine
34     10     12    28    Gabes
33      5     12    34    Biskra
33     22     12    26    Cyrene
30     18     14    29    Sirte
25      5     14    35    Sahara
25     25     15    31    Libyan Desert
38    -28     14    22    Azores
17      5     22    31    Niger
15     25     23    30    Darfur
5      20     26    25    Congo
-8     25     24    21    Katanga
0      35     22    21    Lake Victoria
-22    22     25    15    Kalahari
-27    27     22    11    Transvaal
-29    30     22    12    Drakensberg
-31.5  25     20    12    Karoo
-20    47     21    15    Antananarivo
57     66    -15    19    Tobolsk
65     70    -21    16.5  Ob
78     70    -23     7    Yamal
73     57    -18    13    Pechora
56.5   60    -13.5  19    Yekaterinburg
61     50    -14    17.5  Kotlas
52     56    -12    22    Orenburg
48     65    -14    24    Turgay
45     60     -8    27    Aral Sea
55     73    -17    20    Omsk
55     83    -17    19.5  Tomsk
46     75    -12    24    Balkhash
40     67      2    28    Samarkand
34.5   69      1    25    Kabul
34.5   62      4    30    Herat
33     72     10    32    Punjab
28.5   77     14    31    Delhi
35     76     -2    22    Kashmir
32     85     -7    13    Tibet, west
33     95    -10    12    Tibet, east
29.7   91      0    16    Lhasa
28     84     12    26    Nepal
23.5   90     18    29    Bengal
21     79     21    29    Nagpur
18     84     23    29    Orissa
39.5   76     -5    26    Kashgar
43.5   87    -12    25    Dzungaria
42     94    -10    27    Hami
43    104    -13    22    Gobi
48    107    -21    18    Urga
53    105    -17.5  18.5  Irkutsk
60     92    -21    19    Yeniseysk
73     90    -27    14.5  Norilsk
84    103    -29     3    Taymyr, north
80    108    -31     9    Taymyr, south
65    115    -34    18    Vilyuy
63    130    -38    19.5  Yakutsk
68    134    -42    16    Verkhoyansk
75    147    -34     8    Indigirka
83    144    -29     4    New Siberian Islands
72    160    -32    13    Kolyma
76    179    -23     3    Wrangel Island
71    175    -22    14    Chukotka
70   -178    -22    14    Chukotka, east
71   -150    -24    15    Brooks Range
66    179    -21    12    Anadyr
61    151    -16    12.5  Magadan
59.5  143    -19    13.5  Okhotsk
56    160    -11    14    Kamchatka
49.5  157     -7    12.5  Kamchatka, south
47    142.8  -10    17.5  Sakhalin, south
53    143    -18    16    Sakhalin, north
53    139    -22    17    Nikolayevsk
49    135    -19    21.5  Khabarovsk
44    132    -12    19    Vladivostok
46    127    -18    23    Harbin
42    123    -11    25    Mukden
40    116     -3    27    Peking
38    112     -5    23.5  Shansi
39.5  109     -9    23    Ordos
36    104     -4.5  23    Lanzhou
36.5  100     -8    16    Koko Nor
30.5  104      6    25.5  Chengdu
29.5  107      8    29    Chungking
30.5  114      4.8  29.5  Wuhan
32    119      3.4  28.5  Nanking
30.5  121.5    5.5  29    Ningpo
37.5  120     -0.5  25    Shantung
34.5  117      1.2  27.5  Suchow
25    102     10    20.5  Yunnan
23    121     18    28    Formosa
37.5  126.5   -2.5  25.5  Seoul
39.5  125.5   -6    25    Pyongyang
40.5  128     -4    23    Hamhung
35.5  129      3.4  25    Pusan
32    131      8    27    Kagoshima
34.8  132.5    5    27    Hiroshima
38.5  139      0.8  24.5  Niigata
37    137      2    25    Kanazawa
38.5  141      2    23    Sendai
35.8  140      6    26    Edo
41    141     -1    21.5  Tsugaru
44.5  142.5   -4.5  20.5  Sapporo
44.5  145.5   -5    16    Nemuro
46.5  148     -5    12    Kurils
15    101     26    29    Siam
21     96     21    29    Burma
16    121     25    28    Luzon
0     114     26    26    Borneo
0     102     26    27    Sumatra
-25   133     29    12    Australia
-30   151     24    11    New South Wales
-34   148     21     9    Murray
-20   145     28    20    Queensland
-31   117     24    13    Swan River
-41   146     16     8    Tasmania
-39   176     17     8.5  Hawke Bay
-42   172     16     6    Canterbury
-45   168     13.5   4.5  Otago
55   -167      0.5  11    Aleutians
61   -151     -8    15    Cook Inlet
57   -154     -1    13    Kodiak
60.5 -162     -9    13    Bristol Bay
66   -150    -22    17    Alaska
75   -157    -25     5    Point Barrow
66   -140    -26    16    Yukon
73   -135    -27    12    Mackenzie
52.5 -135.5    4    15    Queen Charlotte Islands
54   -131      3    14    Prince Rupert
57   -130    -14    14.5  Stikine
53   -125    -10    15    Fraser
48.5 -126      5    18.5  Vancouver
49   -131      5.5  15    Nootka Sound
45   -126.5    6    18    Columbia
41   -127.5    8.5  16    Oregon
36.5 -126.5   10.5  17    San Francisco
37   -122      6    24    Sierra Nevada
23   -115     18    26    Baja California
30   -115     12    33    Arizona
33   -108      1    23    Santa Fe
37.5 -108     -1    23.5  Colorado
39   -116     -1    25    Great Basin
46   -120     -2    21.5  Spokane
50   -118     -7    17    Calgary
53   -116    -11    17    Edmonton
45   -110     -5    23    Yellowstone
48   -100    -17    19.5  Winnipeg
51   -108    -15    19    Saskatchewan
60   -113    -26    17    Great Slave Lake
62    -96    -31    10    Chesterfield Inlet
42    -97     -9    23    Minnesota
38    -91     -4    24    Chicago
35    -94      0.5  27    Saint Louis
36   -100     -1    27    Kansas
31   -101      5    28    Oklahoma
27   -101      9    30    Texas
25.5  -94     12    28.5  New Orleans
29.5  -88      7    27    Atlanta
23    -86     18    28    Florida
28.5  -83.5   10    28    Charleston
31.5  -80      6.5  27    Cape Hatteras
33.5  -80.5    3    26    Chesapeake Bay
35    -79.5    1.2  25.5  Delaware
36.5  -77      0.4  25    New York
38.5  -80     -4    22.5  Albany
36    -85     -2    24    Pittsburgh
40    -86     -4.5  22    Toronto
40.5  -74     -6.5  19.5  Maine
40    -67     -4.5  19    Nova Scotia
42    -65     -4.5  18.5  Cape Breton
41.5  -81     -9.5  21    Montreal
43    -80.5  -12    19.5  Quebec
43.5  -73.5  -10    17    Gaspe
46    -71    -14    15.5  Mouth of the Saint Lawrence
44.5  -63     -6    16.5  Newfoundland, west
43.5  -58     -4.5  16    Newfoundland, east
46.5  -60     -8    14.5  Newfoundland, north
49    -62    -11    14    Belle Isle
54    -66    -17    11    Labrador
59    -72    -20     8    Cape Chidley
52    -78    -23    13    Ungava, south
58    -81    -24    11    Ungava, north
50    -88    -20    16    James Bay
61    -76    -25     8    Baffin Island, south
66    -80    -27     6    Baffin Island
73    -88    -30     4    Baffin Island, north
62    -88    -29     9    Southampton Island
70    -97    -32     8    King William Island
76    -97    -31     5    Somerset Island
73   -112    -30     8    Victoria Island
77   -124    -30     5    Banks Island
81   -115    -33     3.5  Melville Island
83   -122    -33     3.5  Prince Patrick Island
81.5 -100    -33     4    Cornwallis Island
79    -86    -31     4    Devon Island
82    -80    -33    -3    Ellesmere Island, south *
82.5  -92    -33    -2    Axel Heiberg Island *
86    -85    -34    -5    Ellesmere Island, north *
51.5  -47     -5     8.5  Cape Farewell
55.5  -49.5   -7     8    Nuuk
61    -53     -9     7.5  Holsteinsborg
67    -56    -13     7    Disko Bay
73    -58    -18     4    Upernavik
78    -70    -24     1    Thule
58.5  -41     -8     6    Greenland, south-east
56    -45    -16    -4    Greenland, ice in the south
60    -45    -24    -7    Greenland, ice
66    -45    -34    -9    Greenland, ice
74    -45    -40   -10    Greenland, ice
53.5  -45.5  -12    -3    Greenland, ice in the south
58    -44.5  -20    -6    Greenland, ice in the south
63    -47    -28    -7    Greenland, ice
65    -41    -28    -6    Greenland, ice in the east
68    -37    -28    -6    Greenland, ice in the east
70    -45    -36    -9    Greenland, ice
70    -34    -28    -6    Greenland, ice in the east
70    -53    -28    -5    Greenland, ice in the west
75    -56    -30    -5    Greenland, ice in the west
75    -32    -30    -6    Greenland, ice in the east
82    -45    -38    -8    Greenland, north
62    -30    -12     2    Blosseville Coast
67    -24    -17     2    Scoresby Sound
74    -20    -20     1    Greenland, east
80    -18    -24    -2    Greenland, north-east *
86    -20    -28    -5    Peary Land *
86    -62    -34    -6    Greenland, north-west *
63    -18     -7.2  10    Iceland, east *
64    -23     -7    10    Iceland, west *
22   -103     15    27    Monterrey
17   -104     17    19    Mexico
20   -108     19    27    Mazatlan
-1    -83     22    22    Quito
-13   -78     17    15    Cuzco
-17   -75     17    13    Titicaca
-24   -77     18    11    Atacama
-32   -76.5   19     8    Aconcagua
-39   -78     19     7    Andes
-46   -79     17     5    Andes, south
-5    -65     27    27    Amazon
-15   -60     25    22    Mato Grosso
-20   -48     23    19    Minas Gerais
-28   -65     27    15    Paraguay
-30   -55     24    13    Rio Grande
-43   -72     21     7    Rio Negro
-44   -81.5   15     8    Chiloe
-48   -75     18     4.5  Chubut
-49   -82     12     5    Chonos
-53   -82.5   10     2.5  Wellington Island
-53   -76     13.5   1    Patagonia
-56.5  -80     9.5   0    Strait of Magellan
-58.3  -77     8.5  -0.5  Tierra del Fuego
-60   -75      7.5  -1    Cape Horn
-54.8  -67.5  10     1    Falkland Islands
-55.8  -49.6   5    -2.5  South Georgia
`;

export interface ClimatePoint {
    /** In degrees, as the game shows them at this place. */
    readonly latitude: number;
    readonly longitude: number;
    /** Usual temperatures in degrees Celsius. */
    readonly january: number;
    readonly july: number;
    readonly name: string;
}

const LINE = /^\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(\S.*)$/;
function read(text: string): ClimatePoint[] {
    return text.trim().split("\n").map((line) => {
        const parts = LINE.exec(line);
        if (!parts) {
            throw new Error(`no climate point: ${line}`);
        }
        const [latitude, longitude, january, july] = parts.slice(1, 5).map(Number) as [number, number, number, number];
        return { latitude, longitude, january, july, name: parts[5]! };
    });
}

/** The ports, by their numbers. */
export const PORT_POINTS: readonly ClimatePoint[] = read(PORTS);
export const POINTS: readonly ClimatePoint[] = [...PORT_POINTS, ...read(OTHERS)];
