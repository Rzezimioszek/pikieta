//! Rejestr narzędzi: nazwy, opisy i parametry. Z tego opisu powstaje formularz w programie, pomoc wiersza
//! poleceń i schemat narzędzi MCP, a [`check`] sprawdza argumenty tak samo dla każdego z nich.

use serde_json::{json, Map, Value};

/// Rodzaj geometrii, którego wymaga parametr warstwy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    Any,
    Polygon,
    Line,
    Point,
}

pub type Options = &'static [(&'static str, &'static str)];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Layer(Shape),
    /// Jedna albo więcej warstw.
    Layers,
    Raster,
    Rasters,
    Number {
        min: Option<f64>,
        max: Option<f64>,
    },
    Choice(Options),
    /// Co najmniej jedna z możliwości.
    Choices(Options),
    Bool,
    /// Pole warstwy podanej w parametrze `of`.
    Field {
        of: &'static str,
        numeric: bool,
    },
    Fields {
        of: &'static str,
        numeric: bool,
    },
    Text,
    /// Wyrażenie na polach i geometrii warstwy podanej w parametrze `of`.
    Expr {
        of: &'static str,
    },
    /// Kod EPSG.
    Crs,
    /// Zapytanie; warstwy nazywają się jak w parametrze `of`.
    Sql {
        of: &'static str,
    },
}

#[derive(Debug, Clone, Copy)]
pub struct Param {
    pub name: &'static str,
    pub label: &'static str,
    pub kind: Kind,
    /// Wartość domyślna w JSON; pusty tekst, gdy jej nie ma.
    pub default: &'static str,
    pub optional: bool,
    pub help: &'static str,
    /// Parametr ma znaczenie tylko, gdy inny ma jedną z tych wartości.
    pub when: Option<(&'static str, &'static [&'static str])>,
}

impl Param {
    const fn new(name: &'static str, label: &'static str, kind: Kind) -> Self {
        Param {
            name,
            label,
            kind,
            default: "",
            optional: false,
            help: "",
            when: None,
        }
    }
    const fn or(mut self, default: &'static str) -> Self {
        self.default = default;
        self
    }
    const fn optional(mut self) -> Self {
        self.optional = true;
        self
    }
    const fn help(mut self, text: &'static str) -> Self {
        self.help = text;
        self
    }
    const fn when(mut self, name: &'static str, is: &'static [&'static str]) -> Self {
        self.when = Some((name, is));
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Output {
    Vector,
    Raster,
}

#[derive(Debug, Clone, Copy)]
pub struct Tool {
    pub name: &'static str,
    pub group: &'static str,
    pub title: &'static str,
    pub about: &'static str,
    pub output: Output,
    pub params: &'static [Param],
}

const fn positive() -> Kind {
    Kind::Number {
        min: Some(0.0),
        max: None,
    }
}
const ANY_NUMBER: Kind = Kind::Number {
    min: None,
    max: None,
};

const LAYER: Param = Param::new("warstwa", "Warstwa", Kind::Layer(Shape::Any));
const POLYGONS: Param = Param::new("warstwa", "Warstwa wieloboków", Kind::Layer(Shape::Polygon));
const LINES: Param = Param::new("warstwa", "Warstwa linii", Kind::Layer(Shape::Line));
const POINTS: Param = Param::new("warstwa", "Warstwa punktów", Kind::Layer(Shape::Point));
const OTHER: Param = Param::new("druga", "Druga warstwa", Kind::Layer(Shape::Any));
const MASK: Param = Param::new("maska", "Warstwa obszaru", Kind::Layer(Shape::Polygon));
const RASTER: Param = Param::new("raster", "Raster", Kind::Raster);
/// Raster, który może się składać z kilku arkuszy.
const SHEETS: Param = Param::new("raster", "Rastry", Kind::Rasters).help(SHEETS_HELP);
const SHEETS_HELP: &str =
    "Można zaznaczyć kilka, np. sąsiednie arkusze NMT. Gdzie się nakładają, liczy się zaznaczony wcześniej.";
const BAND: Param = Param::new(
    "kanal",
    "Kanał",
    Kind::Number {
        min: Some(1.0),
        max: None,
    },
)
.or("1");
const NET_LINES: Param = Param::new("warstwa", "Sieć (linie)", Kind::Layer(Shape::Line))
    .help("Linie łączą się we wspólnych wierzchołkach i tam, gdzie koniec jednej leży na drugiej.");
const NET_NAME: Param = Param::new(
    "nazwa",
    "Nazwa punktu z pola",
    Kind::Field {
        of: "punkty",
        numeric: false,
    },
)
.optional()
.help("Bez wyboru: kolejne numery.");
const NET_COST: Param = Param::new(
    "koszt",
    "Licz według",
    Kind::Choice(&[("dlugosc", "długości"), ("czas", "czasu")]),
)
.or("\"dlugosc\"");
const NET_SPEED: Param = Param::new("predkosc", "Prędkość [km/h]", positive())
    .or("50")
    .when("koszt", &["czas"]);
const NET_SPEED_FIELD: Param = field("pole_predkosci", "Prędkość z pola [km/h]", true)
    .when("koszt", &["czas"])
    .help("Linie bez wartości mają prędkość podaną wyżej.");
const NET_WAY: Param = field("pole_kierunku", "Kierunek ruchu z pola", false)
    .help("Bez wyboru: wszędzie w obie strony.");
const NET_FORWARD: Param =
    Param::new("w_przod", "Wartość „tylko zgodnie z linią”", Kind::Text).optional();
const NET_BACK: Param =
    Param::new("w_tyl", "Wartość „tylko przeciwnie do linii”", Kind::Text).optional();
const NET_FAR: Param = Param::new("odleglosc", "Punkt najdalej od sieci [m]", positive())
    .or("0")
    .help("0: bez ograniczenia. Punkt dołącza do najbliższego miejsca sieci.");
const NET_CROSS: Param = Param::new(
    "przeciecia",
    "Połącz linie także w przecięciach",
    Kind::Bool,
)
.or("false")
.help("Dla sieci bez węzłów na skrzyżowaniach. Wiadukty też staną się skrzyżowaniami.");
const NET_SNAP: Param = Param::new("tolerancja", "Tolerancja połączeń [m]", positive()).or("0.01");
const SLIVERS: Param = Param::new("skrawki", "Pomiń części mniejsze niż [m²]", positive())
    .or("0.01")
    .help("Granice, które prawie się pokrywają, zostawiają wąskie skrawki.");

const fn fields(name: &'static str, label: &'static str) -> Param {
    Param::new(
        name,
        label,
        Kind::Fields {
            of: "warstwa",
            numeric: false,
        },
    )
    .optional()
}
const fn field(name: &'static str, label: &'static str, numeric: bool) -> Param {
    Param::new(
        name,
        label,
        Kind::Field {
            of: "warstwa",
            numeric,
        },
    )
    .optional()
}
const fn flag(name: &'static str, label: &'static str, on: bool) -> Param {
    Param::new(name, label, Kind::Bool).or(if on { "true" } else { "false" })
}
const fn between(min: f64, max: f64) -> Kind {
    Kind::Number {
        min: Some(min),
        max: Some(max),
    }
}
const EXPRESSION: Kind = Kind::Expr { of: "warstwa" };
const RESAMPLING: Param = Param::new(
    "metoda",
    "Wartości komórek",
    Kind::Choice(&[
        ("bilinear", "interpolacja dwuliniowa (wysokości)"),
        ("cubic", "interpolacja sześcienna"),
        ("nearest", "najbliższa komórka (klasy, mapy)"),
        ("average", "średnia"),
    ]),
)
.or("\"bilinear\"");

const RELATION: Options = &[
    ("przecina", "przecina albo dotyka"),
    ("nachodzi", "nachodzi (samo dotknięcie się nie liczy)"),
    ("wewnatrz", "leży wewnątrz"),
    ("zawiera", "zawiera"),
    ("odleglosc", "leży nie dalej niż"),
];
const RELATION_PARAM: Param = Param::new(
    "relacja",
    "Obiekt warstwy względem drugiej",
    Kind::Choice(RELATION),
)
.or("\"przecina\"");
const RELATION_DISTANCE: Param =
    Param::new("odleglosc", "Odległość [m]", positive()).when("relacja", &["odleglosc"]);

const STATS: Options = &[
    ("mean", "średnia"),
    ("min", "najmniejsza"),
    ("max", "największa"),
    ("sum", "suma"),
    ("count", "liczba komórek"),
    ("stddev", "odchylenie standardowe"),
    ("median", "mediana"),
    ("mode", "najczęstsza"),
    ("variety", "liczba różnych wartości"),
];

const VECTOR: &str = "Warstwy";
const GEOMETRY: &str = "Geometria";
const TABLE: &str = "Tabela i położenie";
const RASTERS: &str = "Rastry";
const NETWORK: &str = "Sieci i trasy";
const TERRAIN: &str = "Woda i widoczność";
const SOLIDS: &str = "Wysokości i 3D";

pub const TOOLS: &[Tool] = &[
    Tool {
        name: "bufor",
        group: VECTOR,
        title: "Bufor",
        about: "Strefa o podanej szerokości wokół obiektów. Ujemna odległość zmniejsza wieloboki.",
        output: Output::Vector,
        params: &[
            LAYER,
            Param::new("odleglosc", "Odległość [m]", ANY_NUMBER).or("10"),
            Param::new(
                "pole",
                "Odległość z pola",
                Kind::Field {
                    of: "warstwa",
                    numeric: true,
                },
            )
            .optional()
            .help("Zamiast jednej odległości. Obiekty bez wartości są pomijane."),
            Param::new("polacz", "Połącz w jeden obszar", Kind::Bool).or("false"),
            Param::new(
                "segmenty",
                "Odcinków na ćwierć okręgu",
                Kind::Number {
                    min: Some(1.0),
                    max: Some(200.0),
                },
            )
            .or("16"),
        ],
    },
    Tool {
        name: "przytnij",
        group: VECTOR,
        title: "Przycięcie",
        about: "Zostawia te części obiektów, które leżą w obszarze drugiej warstwy. Atrybuty się nie zmieniają.",
        output: Output::Vector,
        params: &[LAYER, MASK, SLIVERS],
    },
    Tool {
        name: "czesc_wspolna",
        group: VECTOR,
        title: "Część wspólna",
        about: "Osobny obiekt dla każdej pary nakładających się obiektów, z atrybutami obu warstw.",
        output: Output::Vector,
        params: &[LAYER, OTHER, SLIVERS],
    },
    Tool {
        name: "suma",
        group: VECTOR,
        title: "Suma warstw",
        about: "Części wspólne z atrybutami obu warstw oraz reszta każdej z nich.",
        output: Output::Vector,
        params: &[
            POLYGONS,
            Param::new("druga", "Druga warstwa wieloboków", Kind::Layer(Shape::Polygon)),
            SLIVERS,
        ],
    },
    Tool {
        name: "roznica",
        group: VECTOR,
        title: "Różnica",
        about: "Usuwa z obiektów to, co leży w obszarze drugiej warstwy.",
        output: Output::Vector,
        params: &[LAYER, MASK, SLIVERS],
    },
    Tool {
        name: "roznica_symetryczna",
        group: VECTOR,
        title: "Różnica symetryczna",
        about: "Części, które należą tylko do jednej z dwóch warstw.",
        output: Output::Vector,
        params: &[
            POLYGONS,
            Param::new("druga", "Druga warstwa wieloboków", Kind::Layer(Shape::Polygon)),
            SLIVERS,
        ],
    },
    Tool {
        name: "rozpusc",
        group: VECTOR,
        title: "Rozpuszczenie granic",
        about: "Łączy wieloboki o tych samych wartościach pól w jeden obiekt. Bez pól łączy całą warstwę.",
        output: Output::Vector,
        params: &[
            POLYGONS,
            Param::new(
                "pola",
                "Pola",
                Kind::Fields {
                    of: "warstwa",
                    numeric: false,
                },
            )
            .optional(),
            Param::new("rozdziel", "Rozdziel części, które się nie stykają", Kind::Bool).or("false"),
        ],
    },
    Tool {
        name: "pierscienie",
        group: VECTOR,
        title: "Strefy wielokrotne",
        about: "Kolejne pierścienie jednakowej szerokości wokół każdego obiektu, np. 0–50, 50–100 i 100–150 m.",
        output: Output::Vector,
        params: &[LAYER, Param::new("odstep", "Szerokość strefy [m]", positive()).or("50"), Param::new("liczba", "Liczba stref", between(1.0, 50.0)).or("3"), Param::new("segmenty", "Odcinków na ćwierć okręgu", between(1.0, 200.0)).or("16")],
    },
    Tool {
        name: "polacz_warstwy",
        group: VECTOR,
        title: "Połączenie warstw",
        about: "Obiekty kilku warstw w jednej. Pola o tej samej nazwie się łączą, brakujące zostają puste.",
        output: Output::Vector,
        params: &[Param::new("warstwy", "Warstwy", Kind::Layers), flag("zrodlo", "Dopisz nazwę warstwy źródłowej", true)],
    },
    Tool {
        name: "podziel",
        group: VECTOR,
        title: "Podział liniami",
        about: "Rozcina wieloboki liniami drugiej warstwy. Linia musi przechodzić przez cały wielobok.",
        output: Output::Vector,
        params: &[POLYGONS, Param::new("linie", "Linie podziału", Kind::Layer(Shape::Line))],
    },
    Tool {
        name: "siatka",
        group: VECTOR,
        title: "Siatka",
        about: "Regularna siatka na zasięgu warstwy: kwadraty, sześciokąty, trójkąty, punkty albo linie.",
        output: Output::Vector,
        params: &[Param::new("warstwa", "Zasięg jak w warstwie", Kind::Layer(Shape::Any)), Param::new("ksztalt", "Kształt", Kind::Choice(&[("kwadraty", "kwadraty"), ("szesciokaty", "sześciokąty"), ("trojkaty", "trójkąty"), ("punkty", "punkty"), ("linie", "linie")])).or("\"kwadraty\""), Param::new("odstep", "Odstęp [m]", positive()).or("100").help("Dla sześciokątów odległość między przeciwległymi bokami, dla trójkątów długość boku."), flag("wyrownaj", "Zacznij od pełnej wielokrotności odstępu", true), flag("tylko_na", "Tylko części, które dotykają obiektów", false)],
    },
    Tool {
        name: "losowe_punkty",
        group: VECTOR,
        title: "Losowe punkty",
        about: "Punkty rozrzucone w wielobokach, np. do kontroli w terenie. To samo ziarno daje te same punkty.",
        output: Output::Vector,
        params: &[POLYGONS, Param::new("liczba", "Punktów w każdym obiekcie", between(1.0, 100000.0)).or("10"), Param::new("odstep", "Najmniejsza odległość między nimi [m]", positive()).or("0"), Param::new("ziarno", "Ziarno", positive()).or("1")],
    },
    Tool {
        name: "napraw",
        group: GEOMETRY,
        title: "Naprawa geometrii",
        about: "Usuwa samoprzecięcia, powtórzone wierzchołki i części bez powierzchni.",
        output: Output::Vector,
        params: &[
            LAYER,
            Param::new("siatka", "Przyciągnij wierzchołki do siatki co [m]", positive())
                .or("0")
                .help("0 zostawia współrzędne bez zmian."),
        ],
    },
    Tool {
        name: "uprosc",
        group: GEOMETRY,
        title: "Uproszczenie",
        about: "Usuwa wierzchołki, które zmieniają kształt mniej niż o podaną wartość.",
        output: Output::Vector,
        params: &[
            LAYER,
            Param::new("tolerancja", "Tolerancja [m]", positive()).or("1"),
            Param::new(
                "metoda",
                "Sposób",
                Kind::Choice(&[
                    ("osobno", "każdy obiekt osobno"),
                    ("wspolne", "wspólne granice wieloboków zostają wspólne"),
                ]),
            )
            .or("\"osobno\""),
        ],
    },
    Tool {
        name: "otoczka",
        group: GEOMETRY,
        title: "Otoczka",
        about: "Najmniejszy wielobok wypukły albo wklęsły, który obejmuje obiekty.",
        output: Output::Vector,
        params: &[
            LAYER,
            Param::new("razem", "Jedna otoczka dla całej warstwy", Kind::Bool).or("true"),
            Param::new(
                "wkleslosc",
                "Dopasowanie do kształtu",
                Kind::Number {
                    min: Some(0.0),
                    max: Some(1.0),
                },
            )
            .or("1")
            .help("1 to otoczka wypukła, bliżej 0 coraz ciaśniejsza."),
        ],
    },
    Tool {
        name: "centroidy",
        group: GEOMETRY,
        title: "Centroidy",
        about: "Środek ciężkości każdego obiektu jako punkt z jego atrybutami.",
        output: Output::Vector,
        params: &[
            LAYER,
            Param::new("wewnatrz", "Punkt zawsze wewnątrz wieloboku", Kind::Bool)
                .or("false")
                .help("Środek ciężkości działki w kształcie litery L może leżeć poza nią."),
        ],
    },
    Tool {
        name: "rozbij",
        group: GEOMETRY,
        title: "Rozbicie na części",
        about: "Obiekty wieloczęściowe zamienia na pojedyncze, z tymi samymi atrybutami.",
        output: Output::Vector,
        params: &[LAYER],
    },
    Tool {
        name: "wierzcholki",
        group: GEOMETRY,
        title: "Wierzchołki",
        about: "Wszystkie wierzchołki obiektów jako punkty.",
        output: Output::Vector,
        params: &[LAYER],
    },
    Tool {
        name: "pomiary",
        group: GEOMETRY,
        title: "Powierzchnia i długość",
        about: "Dodaje pola: powierzchnia i obwód wieloboków, długość linii, współrzędne środka. Liczy na płaszczyźnie układu.",
        output: Output::Vector,
        params: &[LAYER],
    },
    Tool {
        name: "zbierz",
        group: GEOMETRY,
        title: "Zebranie w wieloczęściowe",
        about: "Obiekty o tych samych wartościach pól w jednym obiekcie wieloczęściowym. Granic nie usuwa.",
        output: Output::Vector,
        params: &[LAYER, fields("pola", "Pola")],
    },
    Tool {
        name: "voronoi",
        group: GEOMETRY,
        title: "Wieloboki Voronoi",
        about: "Dla każdego punktu obszar, z którego jest do niego najbliżej.",
        output: Output::Vector,
        params: &[POINTS, Param::new("zapas", "Zapas wokół punktów [%]", between(0.0, 1000.0)).or("10").help("Część szerokości i wysokości zasięgu warstwy.")],
    },
    Tool {
        name: "delaunay",
        group: GEOMETRY,
        title: "Triangulacja Delaunaya",
        about: "Siatka trójkątów rozpięta na punktach, z numerami wierzchołków.",
        output: Output::Vector,
        params: &[POINTS],
    },
    Tool {
        name: "punkty_wzdluz",
        group: GEOMETRY,
        title: "Punkty wzdłuż linii",
        about: "Punkty co stałą odległość, z kilometrażem i azymutem. Działa też na granicach wieloboków.",
        output: Output::Vector,
        params: &[LAYER, Param::new("odstep", "Odstęp [m]", positive()).or("100"), flag("koniec", "Dodaj punkt na końcu", true)],
    },
    Tool {
        name: "podziel_linie",
        group: GEOMETRY,
        title: "Podział linii",
        about: "Dzieli linie na części o podanej długości albo na pojedyncze odcinki.",
        output: Output::Vector,
        params: &[LINES, Param::new("sposob", "Sposób", Kind::Choice(&[("dlugosc", "co stałą odległość"), ("odcinki", "w każdym wierzchołku")])).or("\"dlugosc\""), Param::new("dlugosc", "Długość części [m]", positive()).or("100").when("sposob", &["dlugosc"])],
    },
    Tool {
        name: "polacz_linie",
        group: GEOMETRY,
        title: "Połączenie linii",
        about: "Skleja linie, które stykają się końcami. W miejscach, gdzie spotykają się trzy lub więcej, zostaje podział.",
        output: Output::Vector,
        params: &[LINES, fields("pola", "Łącz tylko przy tych samych wartościach pól")],
    },
    Tool {
        name: "linie_na_wieloboki",
        group: GEOMETRY,
        title: "Linie na wieloboki",
        about: "Zamyka w wieloboki obszary otoczone liniami. Linie mogą się przecinać.",
        output: Output::Vector,
        params: &[LINES],
    },
    Tool {
        name: "wieloboki_na_linie",
        group: GEOMETRY,
        title: "Wieloboki na linie",
        about: "Granice wieloboków, razem z otworami, jako linie.",
        output: Output::Vector,
        params: &[POLYGONS],
    },
    Tool {
        name: "punkty_na_linie",
        group: GEOMETRY,
        title: "Punkty na linię",
        about: "Łączy punkty po kolei w linię albo wielobok, np. punkty graniczne z terenu.",
        output: Output::Vector,
        params: &[POINTS, field("kolejnosc", "Kolejność według pola", false).help("Bez wyboru: jak w warstwie."), field("grupa", "Osobno dla wartości pola", false), flag("zamknij", "Zamknij w wielobok", false)],
    },
    Tool {
        name: "zageszczenie",
        group: GEOMETRY,
        title: "Zagęszczenie wierzchołków",
        about: "Dodaje wierzchołki tak, żeby żaden odcinek nie był dłuższy niż podany. Przydatne przed zmianą układu.",
        output: Output::Vector,
        params: &[LAYER, Param::new("odstep", "Najdłuższy odcinek [m]", positive()).or("50")],
    },
    Tool {
        name: "prostokat",
        group: GEOMETRY,
        title: "Prostokąt ograniczający",
        about: "Najmniejszy prostokąt wokół każdego obiektu, z długościami boków i azymutem dłuższego.",
        output: Output::Vector,
        params: &[LAYER, flag("obrocony", "Dopasuj obrót do obiektu", false)],
    },
    Tool {
        name: "usun_otwory",
        group: GEOMETRY,
        title: "Usunięcie otworów",
        about: "Wypełnia otwory w wielobokach.",
        output: Output::Vector,
        params: &[POLYGONS, Param::new("najwieksze", "Tylko mniejsze niż [m²]", positive()).optional().help("Bez wartości: wszystkie.")],
    },
    Tool {
        name: "przeksztalc",
        group: GEOMETRY,
        title: "Przesunięcie, obrót i skala",
        about: "Przesuwa, obraca i skaluje obiekty. Obrót i skala są względem środka zasięgu.",
        output: Output::Vector,
        params: &[LAYER, Param::new("polnoc", "Przesunięcie na północ, X [m]", ANY_NUMBER).or("0"), Param::new("wschod", "Przesunięcie na wschód, Y [m]", ANY_NUMBER).or("0"), Param::new("obrot", "Obrót w prawo [g]", ANY_NUMBER).or("0"), Param::new("skala", "Skala", ANY_NUMBER).or("1"), flag("osobno", "Każdy obiekt względem własnego środka", false)],
    },
    Tool {
        name: "wygladz",
        group: GEOMETRY,
        title: "Wygładzenie",
        about: "Ścina narożniki linii i wieloboków, np. po zamianie rastra na wieloboki albo na warstwicach.",
        output: Output::Vector,
        params: &[LAYER, Param::new("powtorzenia", "Powtórzenia", between(1.0, 8.0)).or("2")],
    },
    Tool {
        name: "przeciecia",
        group: GEOMETRY,
        title: "Przecięcia linii",
        about: "Punkty, w których linie się przecinają, z atrybutami obu.",
        output: Output::Vector,
        params: &[LINES, Param::new("druga", "Druga warstwa linii", Kind::Layer(Shape::Line)).optional().help("Bez wyboru: przecięcia obiektów pierwszej warstwy między sobą.")],
    },
    Tool {
        name: "zlacz_tabele",
        group: TABLE,
        title: "Złączenie po polu",
        about: "Dopisuje pola z drugiej warstwy tam, gdzie wartości wskazanych pól są równe.",
        output: Output::Vector,
        params: &[
            LAYER,
            Param::new(
                "pole",
                "Pole warstwy",
                Kind::Field {
                    of: "warstwa",
                    numeric: false,
                },
            ),
            OTHER,
            Param::new(
                "pole_drugiej",
                "Pole drugiej warstwy",
                Kind::Field {
                    of: "druga",
                    numeric: false,
                },
            ),
            Param::new(
                "pola",
                "Dopisz pola",
                Kind::Fields {
                    of: "druga",
                    numeric: false,
                },
            )
            .optional()
            .help("Bez wyboru: wszystkie."),
            Param::new("tylko_pasujace", "Pomiń obiekty bez pary", Kind::Bool).or("false"),
        ],
    },
    Tool {
        name: "zlacz_przestrzennie",
        group: TABLE,
        title: "Złączenie po położeniu",
        about: "Dopisuje pola z tych obiektów drugiej warstwy, które spełniają warunek położenia.",
        output: Output::Vector,
        params: &[
            LAYER,
            OTHER,
            RELATION_PARAM,
            RELATION_DISTANCE,
            Param::new(
                "sposob",
                "Gdy pasuje kilka",
                Kind::Choice(&[
                    ("pierwszy", "pierwszy z nich"),
                    ("najwiekszy", "ten z największą częścią wspólną"),
                    ("kazdy", "osobny obiekt dla każdego"),
                    ("podsumuj", "liczba oraz suma i średnia pól"),
                ]),
            )
            .or("\"pierwszy\""),
            Param::new(
                "pola",
                "Dopisz pola",
                Kind::Fields {
                    of: "druga",
                    numeric: false,
                },
            )
            .optional()
            .help("Bez wyboru: wszystkie, a w podsumowaniu sama liczba."),
            Param::new("tylko_pasujace", "Pomiń obiekty bez pary", Kind::Bool).or("false"),
        ],
    },
    Tool {
        name: "wybierz",
        group: TABLE,
        title: "Wybór po położeniu",
        about: "Zostawia obiekty, które spełniają warunek położenia względem drugiej warstwy.",
        output: Output::Vector,
        params: &[
            LAYER,
            OTHER,
            RELATION_PARAM,
            RELATION_DISTANCE,
            Param::new("odwroc", "Zostaw te, które go nie spełniają", Kind::Bool).or("false"),
        ],
    },
    Tool {
        name: "najblizszy",
        group: TABLE,
        title: "Najbliższy obiekt",
        about: "Dopisuje odległość do najbliższego obiektu drugiej warstwy i jego pola.",
        output: Output::Vector,
        params: &[
            LAYER,
            OTHER,
            Param::new("najdalej", "Szukaj nie dalej niż [m]", positive()).optional(),
            Param::new(
                "pola",
                "Dopisz pola",
                Kind::Fields {
                    of: "druga",
                    numeric: false,
                },
            )
            .optional()
            .help("Bez wyboru: wszystkie."),
        ],
    },
    Tool {
        name: "sql",
        group: TABLE,
        title: "Zapytanie SQL",
        about: "SELECT z jednej warstwy: warunki, wyrażenia, GROUP BY, ORDER BY, LIMIT, LEFT JOIN po polu, ST_Area, ST_Length, ST_Buffer, ST_Centroid. Warstw nie zmienia.",
        output: Output::Vector,
        params: &[
            Param::new("warstwy", "Warstwy", Kind::Layers),
            Param::new("zapytanie", "Zapytanie", Kind::Sql { of: "warstwy" }),
        ],
    },
    Tool {
        name: "filtruj",
        group: TABLE,
        title: "Wybór wyrażeniem",
        about: "Zostawia obiekty, dla których warunek jest spełniony.",
        output: Output::Vector,
        params: &[LAYER, Param::new("warunek", "Warunek", EXPRESSION).help("Np. \"pow\" > 1000 AND \"obreb\" = 'A' albo $area > 500.")],
    },
    Tool {
        name: "oblicz_pole",
        group: TABLE,
        title: "Obliczenie pola",
        about: "Wpisuje do pola wynik wyrażenia. Pola, którego nie ma, dodaje.",
        output: Output::Vector,
        params: &[LAYER, Param::new("pole", "Nazwa pola", Kind::Text).or("\"wynik\""), Param::new("wyrazenie", "Wyrażenie", EXPRESSION).help("Np. round($area, 2) albo \"cena\" * 1.23."), Param::new("rodzaj", "Rodzaj pola", Kind::Choice(&[("auto", "według wyniku"), ("calkowita", "liczba całkowita"), ("liczba", "liczba"), ("tekst", "tekst")])).or("\"auto\"")],
    },
    Tool {
        name: "duplikaty",
        group: TABLE,
        title: "Usunięcie powtórzeń",
        about: "Zostawia pierwszy z obiektów o tej samej geometrii albo tych samych wartościach pól.",
        output: Output::Vector,
        params: &[LAYER, Param::new("wedlug", "Powtórzenie to ta sama", Kind::Choice(&[("geometria", "geometria"), ("pola", "wartość pól")])).or("\"geometria\""), Param::new("pola", "Pola", Kind::Fields { of: "warstwa", numeric: false }).when("wedlug", &["pola"])],
    },
    Tool {
        name: "zmien_uklad",
        group: TABLE,
        title: "Zmiana układu",
        about: "Warstwa przeliczona do innego układu współrzędnych.",
        output: Output::Vector,
        params: &[LAYER, Param::new("epsg", "Układ wyniku", Kind::Crs)],
    },
    Tool {
        name: "topologia",
        group: TABLE,
        title: "Kontrola topologii",
        about: "Szuka błędów w warstwie, która ma pokrywać teren bez luk i nakładania, np. w działkach. Wynik to miejsca błędów.",
        output: Output::Vector,
        params: &[POLYGONS, Param::new(
                "bledy",
                "Szukaj",
                Kind::Choices(&[
                    ("geometria", "niepoprawna geometria"),
                    ("nakladanie", "nakładanie się"),
                    ("luki", "luki między obiektami"),
                    ("wierzcholki", "wierzchołek bez pary na granicy sąsiada"),
                ]),
            )
            .or("[\"geometria\",\"nakladanie\",\"luki\",\"wierzcholki\"]"), Param::new("najmniejsze", "Pomiń nakładanie i luki mniejsze niż [m²]", positive()).or("0.01"), Param::new("tolerancja", "Szukaj wierzchołków nie dalej niż [m]", positive()).or("0.05"), Param::new("postac", "Pokaż jako", Kind::Choice(&[("punkty", "punkty, wszystkie błędy"), ("obszary", "wieloboki nakładania i luk")])).or("\"punkty\"")],
    },
    Tool {
        name: "czyszczenie",
        group: GEOMETRY,
        title: "Usunięcie nakładek i luk",
        about: "Dopasowuje do siebie wieloboki, które powinny się stykać, np. działki: usuwa nakładki i wąskie luki, a wspólne granice mają te same wierzchołki. Najpierw sprawdź warstwę narzędziem „Kontrola topologii”.",
        output: Output::Vector,
        params: &[
            POLYGONS,
            Param::new("luka", "Wypełnij luki nie szersze niż [m]", positive()).or("0.1").help("0: luki zostają. Szersze (drogi, rowy) się nie zmieniają. Luka dołącza do obiektu z najdłuższą wspólną granicą."),
            Param::new("nakladki", "Nakładka przypada obiektowi", Kind::Choice(&[("longest-border", "z najdłuższą wspólną granicą"), ("max-area", "większemu"), ("min-area", "mniejszemu"), ("min-index", "pierwszemu w warstwie")])).or("\"longest-border\""),
            Param::new("przyciaganie", "Połącz wierzchołki bliższe niż [m]", positive()).or("0.001").help("Usuwa różnice zaokrągleń. Wartość większa niż dokładność danych przesunie granice."),
        ],
    },
    Tool {
        name: "statystyki_strefowe",
        group: RASTERS,
        title: "Statystyki strefowe",
        about: "Dopisuje do wieloboków statystyki komórek rastra, których środki leżą wewnątrz.",
        output: Output::Vector,
        params: &[
            POLYGONS,
            RASTER,
            BAND,
            Param::new("statystyki", "Statystyki", Kind::Choices(STATS)).or("[\"mean\",\"min\",\"max\"]"),
            Param::new("przedrostek", "Początek nazw pól", Kind::Text).or("\"r\""),
        ],
    },
    Tool {
        name: "probkuj",
        group: RASTERS,
        title: "Wartości rastra w punktach",
        about: "Dopisuje do punktów wartość rastra, np. wysokość z NMT. Między środkami komórek interpoluje.",
        output: Output::Vector,
        params: &[
            Param::new("warstwa", "Warstwa punktów", Kind::Layer(Shape::Point)),
            SHEETS,
            BAND,
            Param::new("pole", "Nazwa pola", Kind::Text).or("\"wartosc\""),
            Param::new("komorka", "Wartość komórki bez interpolacji", Kind::Bool)
                .or("false")
                .help("Dla map klas, np. pokrycia terenu."),
        ],
    },
    Tool {
        name: "wektoryzuj",
        group: RASTERS,
        title: "Raster na wieloboki",
        about: "Sąsiednie komórki o tej samej wartości łączy w wielobok. Dla rastrów z klasami, nie dla wysokości.",
        output: Output::Vector,
        params: &[
            RASTER,
            BAND,
            Param::new("pole", "Nazwa pola", Kind::Text).or("\"wartosc\""),
            Param::new("rogi", "Łącz komórki stykające się rogiem", Kind::Bool).or("false"),
        ],
    },
    Tool {
        name: "rasteryzuj",
        group: RASTERS,
        title: "Warstwa na raster",
        about: "Zapisuje obiekty w komórkach rastra: wartość z pola albo jedną liczbę.",
        output: Output::Raster,
        params: &[
            LAYER,
            Param::new(
                "pole",
                "Wartość z pola",
                Kind::Field {
                    of: "warstwa",
                    numeric: true,
                },
            )
            .optional(),
            Param::new("wartosc", "Wartość, gdy nie wybrano pola", ANY_NUMBER).or("1"),
            Param::new("komorka", "Komórka [m]", positive()).or("1"),
            Param::new("wzor", "Siatka jak w rastrze", Kind::Raster)
                .optional()
                .help("Ten sam zasięg, układ i komórka. Potrzebne do kalkulatora rastrów."),
            Param::new("dotkniete", "Także komórki tylko dotknięte", Kind::Bool).or("false"),
        ],
    },
    Tool {
        name: "warstwice",
        group: RASTERS,
        title: "Warstwice",
        about: "Linie o równej wysokości z rastra wysokościowego.",
        output: Output::Vector,
        params: &[RASTER, Param::new("odstep", "Odstęp [m]", positive()).or("1")],
    },
    Tool {
        name: "teren",
        group: RASTERS,
        title: "Analiza terenu",
        about: "Raster policzony z modelu wysokościowego: spadki, ekspozycja, cieniowanie albo szorstkość.",
        output: Output::Raster,
        params: &[
            RASTER,
            Param::new(
                "rodzaj",
                "Rodzaj",
                Kind::Choice(&[
                    ("slope", "spadki"),
                    ("aspect", "ekspozycja"),
                    ("hillshade", "cieniowanie"),
                    ("tri", "nierówność (TRI)"),
                    ("tpi", "położenie względem otoczenia (TPI)"),
                    ("roughness", "szorstkość"),
                ]),
            )
            .or("\"slope\""),
            Param::new("procent", "W procentach zamiast w stopniach", Kind::Bool)
                .or("false")
                .when("rodzaj", &["slope"]),
        ],
    },
    Tool {
        name: "kalkulator_rastrow",
        group: RASTERS,
        title: "Kalkulator rastrów",
        about: "Nowy raster z wyrażenia. Rastry nazywają się kolejno A, B, C i muszą mieć ten sam układ i komórkę.",
        output: Output::Raster,
        params: &[
            Param::new("rastry", "Rastry", Kind::Rasters),
            Param::new("wyrazenie", "Wyrażenie", Kind::Text)
                .or("\"A\"")
                .help("Np. A - B albo where(A > 100, 1, 0)."),
        ],
    },
    Tool {
        name: "interpoluj",
        group: RASTERS,
        title: "Interpolacja z punktów",
        about: "Raster z wartości w punktach, np. model wysokości z pomiaru.",
        output: Output::Raster,
        params: &[POINTS, field("pole", "Wartość z pola", true).help("Bez wyboru: wysokość zapisana w geometrii."), Param::new("metoda", "Sposób", Kind::Choice(&[("tin", "trójkąty (TIN)"), ("idw", "ważenie odległością (IDW)"), ("nearest", "najbliższy punkt")])).or("\"tin\""), Param::new("komorka", "Komórka [m]", positive()).or("1"), Param::new("potega", "Wykładnik odległości", between(0.1, 10.0)).or("2").when("metoda", &["idw"]), Param::new("sasiadow", "Najbliższych punktów", between(1.0, 200.0)).or("12").when("metoda", &["idw"])],
    },
    Tool {
        name: "kriging",
        group: RASTERS,
        title: "Kriging",
        about: "Interpolacja, która wagi punktów bierze ze zmienności samych danych (wariogramu dopasowanego automatycznie). Podaje też, jak dokładny jest wynik w każdym miejscu.",
        output: Output::Raster,
        params: &[
            POINTS,
            field("pole", "Wartość z pola", true).help("Bez wyboru: wysokość zapisana w geometrii."),
            Param::new("komorka", "Komórka [m]", positive()).or("5"),
            Param::new("wynik", "Wynik", Kind::Choice(&[("wartosc", "wartość"), ("blad", "błąd średni (odchylenie standardowe)")])).or("\"wartosc\""),
            Param::new("model", "Model wariogramu", Kind::Choice(&[("auto", "najlepiej dopasowany"), ("sferyczny", "sferyczny"), ("wykladniczy", "wykładniczy"), ("gaussowski", "gaussowski (bardzo gładkie zjawiska)"), ("liniowy", "liniowy (bez progu)")])).or("\"auto\""),
            Param::new("sasiadow", "Najbliższych punktów", between(3.0, 100.0)).or("16"),
            Param::new("zasieg", "Nie dalej od punktu niż [m]", positive()).or("0").help("0: bez ograniczenia. Dalej od pomiaru wynik jest zgadywaniem."),
            Param::new("obszar", "Tylko w obszarze", Kind::Layer(Shape::Polygon)).optional(),
        ],
    },
    Tool {
        name: "gestosc",
        group: RASTERS,
        title: "Mapa cieplna",
        about: "Raster z gęstością punktów: gdzie jest ich najwięcej, np. zdarzeń, drzew albo transakcji. Wartości to liczba (albo suma pola) na hektar.",
        output: Output::Raster,
        params: &[
            POINTS,
            field("pole", "Waga z pola", true),
            Param::new("promien", "Promień [m]", positive()).or("50").help("Większy promień daje gładszą mapę."),
            Param::new("komorka", "Komórka [m]", positive()).or("5"),
        ],
    },
    Tool {
        name: "przytnij_raster",
        group: RASTERS,
        title: "Przycięcie rastra",
        about: "Zostawia komórki, których środki leżą w obszarze warstwy. Wartości się nie zmieniają.",
        output: Output::Raster,
        params: &[RASTER, MASK],
    },
    Tool {
        name: "polacz_rastry",
        group: RASTERS,
        title: "Połączenie rastrów",
        about: "Składa arkusze w jeden raster, np. sąsiednie arkusze NMT. Przy nakładaniu wygrywa pierwszy z listy.",
        output: Output::Raster,
        params: &[Param::new("rastry", "Rastry", Kind::Rasters)],
    },
    Tool {
        name: "uklad_rastra",
        group: RASTERS,
        title: "Zmiana układu rastra",
        about: "Raster przeliczony do innego układu współrzędnych.",
        output: Output::Raster,
        params: &[RASTER, Param::new("epsg", "Układ wyniku", Kind::Crs), Param::new("komorka", "Komórka w jednostkach układu", positive()).optional().help("Bez wartości: dobrana do danych."), RESAMPLING],
    },
    Tool {
        name: "wypelnij",
        group: RASTERS,
        title: "Wypełnienie luk",
        about: "Komórki bez danych dostają wartości z otoczenia.",
        output: Output::Raster,
        params: &[RASTER, BAND, Param::new("odleglosc", "Szukaj nie dalej niż [komórek]", between(1.0, 100000.0)).or("100")],
    },
    Tool {
        name: "trasa",
        group: NETWORK,
        title: "Najkrótsza trasa",
        about: "Droga po sieci linii (drogi, przewody, cieki) przez podane punkty: w kolejności warstwy, w najkrótszej kolejności albo z pierwszego punktu do każdego z pozostałych.",
        output: Output::Vector,
        params: &[
            NET_LINES,
            Param::new("punkty", "Punkty na trasie", Kind::Layer(Shape::Point)),
            NET_NAME,
            Param::new("kolejnosc", "Kolejność", Kind::Choice(&[("warstwa", "jak w warstwie"), ("najkrotsza", "najkrótsza, od pierwszego punktu"), ("gwiazda", "z pierwszego do każdego osobno")])).or("\"warstwa\""),
            Param::new("powrot", "Wróć na początek", Kind::Bool).or("false").when("kolejnosc", &["warstwa", "najkrotsza"]),
            NET_COST, NET_SPEED, NET_SPEED_FIELD, NET_WAY, NET_FORWARD, NET_BACK, NET_FAR, NET_CROSS, NET_SNAP,
        ],
    },
    Tool {
        name: "najblizszy_cel",
        group: NETWORK,
        title: "Najbliższy cel w sieci",
        about: "Dla każdego punktu trasa do najbliższych celów liczona po sieci, a nie w linii prostej, np. z budynków do hydrantów.",
        output: Output::Vector,
        params: &[
            NET_LINES,
            Param::new("punkty", "Skąd", Kind::Layer(Shape::Point)),
            NET_NAME,
            Param::new("cele", "Dokąd", Kind::Layer(Shape::Point)),
            Param::new("nazwa_celu", "Nazwa celu z pola", Kind::Field { of: "cele", numeric: false }).optional().help("Bez wyboru: kolejne numery."),
            Param::new("ile", "Ile najbliższych celów", between(1.0, 1000.0)).or("1"),
            Param::new("najwyzej", "Nie dalej niż [m albo min]", positive()).or("0").help("0: bez ograniczenia."),
            NET_COST, NET_SPEED, NET_SPEED_FIELD, NET_WAY, NET_FORWARD, NET_BACK, NET_FAR, NET_CROSS, NET_SNAP,
        ],
    },
    Tool {
        name: "zasieg_sieci",
        group: NETWORK,
        title: "Zasięg w sieci",
        about: "Dokąd da się dojść albo dojechać z punktów za podaną długość lub czas (izochrony): odcinki sieci albo obszar wokół nich.",
        output: Output::Vector,
        params: &[
            NET_LINES,
            Param::new("punkty", "Skąd", Kind::Layer(Shape::Point)),
            NET_NAME,
            Param::new("progi", "Progi [m albo min]", Kind::Text).or("\"500; 1000\"").help("Jeden albo kilka, rozdzielone średnikiem."),
            Param::new("wynik", "Wynik", Kind::Choice(&[("linie", "odcinki sieci"), ("obszar", "obszar")])).or("\"linie\""),
            Param::new("wkleslosc", "Dopasowanie obszaru (0 ciasne, 1 wypukłe)", between(0.0, 1.0)).or("0.1").when("wynik", &["obszar"]),
            Param::new("podzial", "Każde miejsce tylko do najbliższego punktu", Kind::Bool).or("true").help("Bez tego każdy punkt ma własny, pełny zasięg, a zasięgi się nakładają."),
            NET_COST, NET_SPEED, NET_SPEED_FIELD, NET_WAY, NET_FORWARD, NET_BACK, NET_FAR, NET_CROSS, NET_SNAP,
        ],
    },
    Tool {
        name: "spojnosc_sieci",
        group: NETWORK,
        title: "Spójność sieci",
        about: "Numeruje części sieci, między którymi nie ma połączenia (największa ma numer 1). Pokazuje przerwy w przewodach i drogach przed liczeniem tras.",
        output: Output::Vector,
        params: &[NET_LINES, NET_CROSS, NET_SNAP],
    },
    Tool {
        name: "cieki",
        group: TERRAIN,
        title: "Cieki z modelu terenu",
        about: "Linie, którymi woda spływa po terenie, od źródeł do brzegu rastra: z rzędem według Strahlera, spadkiem i powierzchnią zlewni.",
        output: Output::Vector,
        params: &[
            RASTER,
            BAND,
            Param::new("prog", "Ciek zaczyna się od zlewni [ha]", positive()).or("1").help("Mniejsza wartość: gęstsza sieć."),
        ],
    },
    Tool {
        name: "zlewnie",
        group: TERRAIN,
        title: "Zlewnie",
        about: "Obszar, z którego woda spływa do wskazanego punktu (przepust, wylot, most), z powierzchnią, wysokościami i najdłuższą drogą spływu. Bez punktów: zlewnie cząstkowe wszystkich cieków.",
        output: Output::Vector,
        params: &[
            RASTER,
            BAND,
            Param::new("punkty", "Punkty ujścia", Kind::Layer(Shape::Point)).optional().help("Bez wyboru: podział całego terenu na zlewnie cieków."),
            Param::new("promien", "Przesuń ujście do cieku nie dalej niż [m]", positive()).or("5").help("Punkt z pomiaru rzadko trafia dokładnie w linię spływu. W tym promieniu brana jest komórka, przez którą płynie najwięcej wody."),
            Param::new("prog", "Ciek zaczyna się od zlewni [ha]", positive()).or("1").help("Tylko bez punktów ujścia."),
        ],
    },
    Tool {
        name: "splyw",
        group: TERRAIN,
        title: "Raster spływu",
        about: "Raster z modelu terenu: powierzchnia zlewni każdej komórki, kierunek spływu, zagłębienia, w których stanie woda, albo teren z wypełnionymi zagłębieniami.",
        output: Output::Raster,
        params: &[
            RASTER,
            BAND,
            Param::new("wynik", "Wynik", Kind::Choice(&[("zlewnia", "powierzchnia zlewni [m²]"), ("zaglebienia", "głębokość zagłębień [m]"), ("wypelniony", "teren bez zagłębień"), ("kierunek", "kierunek spływu [°]")])).or("\"zlewnia\""),
        ],
    },
    Tool {
        name: "widocznosc",
        group: TERRAIN,
        title: "Widoczność z punktów",
        about: "Z ilu punktów widać każde miejsce terenu. Uwzględnia krzywiznę Ziemi i refrakcję. Na modelu pokrycia (NMPT) zasłaniają też budynki i drzewa.",
        output: Output::Raster,
        params: &[
            RASTER,
            BAND,
            Param::new("punkty", "Punkty obserwacji", Kind::Layer(Shape::Point)),
            Param::new("oko", "Wysokość oka albo anteny nad terenem [m]", positive()).or("1.6"),
            Param::new("cel", "Wysokość celu nad terenem [m]", positive()).or("0"),
            Param::new("zasieg", "Najwyżej do [m]", positive()).or("0").help("0: bez ograniczenia."),
        ],
    },
    Tool {
        name: "wysokosci",
        group: SOLIDS,
        title: "Wysokości wierzchołków",
        about: "Rzutuje obiekty na powierzchnię albo wpisuje im wysokość. Wynik ma współrzędną H w każdym wierzchołku.",
        output: Output::Vector,
        params: &[LAYER, Param::new("skad", "Wysokość z", Kind::Choice(&[("raster", "rastra (NMT)"), ("warstwa", "warstwy 3D: TIN, bryły"), ("pole", "pola"), ("stala", "podanej wartości"), ("obecna", "obecnej wysokości, z poprawką"), ("brak", "nikąd: usuń wysokości")])).or("\"raster\""), SHEETS.optional().when("skad", &["raster"]), Param::new("powierzchnia", "Warstwa z powierzchnią", Kind::Layer(Shape::Polygon)).optional().when("skad", &["warstwa"]).help("Bierze najwyższą powierzchnię nad punktem i dodaje wierzchołki na jej krawędziach."), Param::new("pole", "Pole", Kind::Field { of: "warstwa", numeric: true }).optional().when("skad", &["pole"]), Param::new("wysokosc", "Wysokość [m]", ANY_NUMBER).or("0").when("skad", &["stala"]), Param::new("odstep", "Dodaj wierzchołki co [m]", positive()).or("0").when("skad", &["raster", "warstwa"]).help("0 zostawia same wierzchołki obiektu; linia między nimi może przechodzić pod terenem."), Param::new("dodaj", "Dodaj do wysokości [m]", ANY_NUMBER).or("0").when("skad", &["raster", "warstwa", "pole", "stala", "obecna"])],
    },
    Tool {
        name: "tin",
        group: SOLIDS,
        title: "Siatka trójkątów (TIN)",
        about: "Model terenu z punktów pomiaru: trójkąty z wysokościami. Można dołączyć linie nieciągłości (skarpy, krawędzie, osie rowów), do których trójkąty się dopasują.",
        output: Output::Vector,
        params: &[POINTS, field("pole", "Wysokość z pola", true).help("Bez wyboru: wysokość zapisana w geometrii."), Param::new("linie", "Linie nieciągłości", Kind::Layer(Shape::Line)).optional().help("Bez wyboru: same punkty. Krawędzie trójkątów idą po tych liniach i żaden trójkąt ich nie przecina. Linie bez wysokości dostają ją z sąsiednich punktów."), Param::new("obszar", "Tylko w obszarze", Kind::Layer(Shape::Polygon)).optional(), Param::new("najdluzszy", "Najdłuższy bok trójkąta [m]", positive()).or("0").help("0: bez ograniczenia. Usuwa długie trójkąty na brzegu i nad miejscami bez pomiaru.")],
    },
    Tool {
        name: "bryly",
        group: SOLIDS,
        title: "Bryły z obrysów",
        about: "Podnosi wieloboki do brył ze ścianami i dachem, np. budynki z obrysów.",
        output: Output::Vector,
        params: &[POLYGONS, field("pole", "Wysokość bryły z pola", true), Param::new("wysokosc", "Wysokość, gdy nie wybrano pola [m]", ANY_NUMBER).or("6"), Param::new("podstawa", "Dół bryły", Kind::Choice(&[("stala", "na podanym poziomie"), ("raster", "na rastrze (NMT)"), ("pole", "z pola"), ("geometria", "z wysokości w geometrii")])).or("\"stala\""), Param::new("poziom", "Poziom dołu [m]", ANY_NUMBER).or("0").when("podstawa", &["stala"]), SHEETS.optional().when("podstawa", &["raster"]), Param::new("pole_podstawy", "Pole z wysokością dołu", Kind::Field { of: "warstwa", numeric: true }).optional().when("podstawa", &["pole"])],
    },
    Tool {
        name: "pomiary_3d",
        group: SOLIDS,
        title: "Pomiary przestrzenne",
        about: "Dodaje długość i powierzchnię liczone w przestrzeni oraz najniższą i najwyższą wysokość.",
        output: Output::Vector,
        params: &[LAYER],
    },
    Tool {
        name: "objetosc",
        group: SOLIDS,
        title: "Objętość mas ziemnych",
        about: "Wykop i nasyp w każdym wieloboku: różnica między rastrem a poziomem albo drugą powierzchnią.",
        output: Output::Vector,
        params: &[POLYGONS, SHEETS, Param::new("odniesienie", "Względem", Kind::Choice(&[("poziom", "podanego poziomu"), ("raster", "drugiej powierzchni")])).or("\"poziom\""), Param::new("poziom", "Poziom [m]", ANY_NUMBER).or("0").when("odniesienie", &["poziom"]), Param::new("drugi", "Rastry drugiej powierzchni", Kind::Rasters).optional().when("odniesienie", &["raster"]).help("Wykop to miejsca, gdzie pierwsza powierzchnia jest wyżej niż druga."), Param::new("krok", "Krok siatki [m]", positive()).or("1")],
    },
];

pub fn find(name: &str) -> Result<&'static Tool, String> {
    TOOLS
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("Nie ma narzędzia {name}."))
}

impl Kind {
    fn json(&self) -> Value {
        let options = |o: Options| -> Value { o.iter().map(|(v, l)| json!([v, l])).collect() };
        match self {
            Kind::Layer(s) => json!({ "type": "layer", "shape": match s {
                Shape::Any => "any", Shape::Polygon => "polygon", Shape::Line => "line", Shape::Point => "point"
            } }),
            Kind::Layers => json!({ "type": "layers" }),
            Kind::Raster => json!({ "type": "raster" }),
            Kind::Rasters => json!({ "type": "rasters" }),
            Kind::Number { min, max } => json!({ "type": "number", "min": min, "max": max }),
            Kind::Choice(o) => json!({ "type": "choice", "options": options(o) }),
            Kind::Choices(o) => json!({ "type": "choices", "options": options(o) }),
            Kind::Bool => json!({ "type": "bool" }),
            Kind::Field { of, numeric } => {
                json!({ "type": "field", "of": of, "numeric": numeric })
            }
            Kind::Fields { of, numeric } => {
                json!({ "type": "fields", "of": of, "numeric": numeric })
            }
            Kind::Text => json!({ "type": "text" }),
            Kind::Expr { of } => json!({ "type": "expr", "of": of }),
            Kind::Crs => json!({ "type": "crs" }),
            Kind::Sql { of } => json!({ "type": "sql", "of": of }),
        }
    }

    /// Parametr, którego wartością jest warstwa albo raster.
    pub fn is_data(&self) -> bool {
        matches!(
            self,
            Kind::Layer(_) | Kind::Layers | Kind::Raster | Kind::Rasters
        )
    }
}

impl Param {
    pub fn default_value(&self) -> Value {
        serde_json::from_str(self.default).unwrap_or(Value::Null)
    }

    /// Czy przy tych argumentach parametr ma znaczenie.
    fn applies(&self, args: &Value, all: &[Param]) -> bool {
        let Some((name, is)) = self.when else {
            return true;
        };
        let given = args[name].as_str().map(str::to_string);
        let v = given.or_else(|| {
            let p = all.iter().find(|p| p.name == name)?;
            p.default_value().as_str().map(str::to_string)
        });
        v.is_some_and(|v| is.contains(&v.as_str()))
    }
}

/// Cały rejestr jako JSON (formularze w programie).
pub fn describe() -> Value {
    TOOLS
        .iter()
        .map(|t| {
            let params: Vec<Value> = t
                .params
                .iter()
                .map(|p| {
                    let mut m = Map::new();
                    m.insert("name".into(), json!(p.name));
                    m.insert("label".into(), json!(p.label));
                    m.insert("kind".into(), p.kind.json());
                    m.insert("default".into(), p.default_value());
                    m.insert("optional".into(), json!(p.optional));
                    if !p.help.is_empty() {
                        m.insert("help".into(), json!(p.help));
                    }
                    if let Some((n, is)) = p.when {
                        m.insert("when".into(), json!([n, is]));
                    }
                    Value::Object(m)
                })
                .collect();
            json!({
                "name": t.name, "group": t.group, "title": t.title, "about": t.about,
                "output": if t.output == Output::Vector { "vector" } else { "raster" },
                "params": params,
            })
        })
        .collect()
}

/// Uzupełnia wartości domyślne i sprawdza rodzaje, zakresy i brakujące parametry. Warstw i rastrów nie
/// sprawdza: podaje je wołający osobno.
pub fn check(tool: &Tool, args: &Value) -> Result<Value, String> {
    let given = args.as_object().cloned().unwrap_or_default();
    if let Some(k) = given
        .keys()
        .find(|k| !tool.params.iter().any(|p| p.name == *k))
    {
        return Err(format!("Narzędzie {} nie ma parametru {k}.", tool.name));
    }
    let mut out = Map::new();
    for p in tool.params.iter().filter(|p| !p.kind.is_data()) {
        if !p.applies(args, tool.params) {
            continue;
        }
        let v = match given.get(p.name) {
            None | Some(Value::Null) => p.default_value(),
            Some(Value::String(s)) if s.trim().is_empty() => p.default_value(),
            Some(v) => v.clone(),
        };
        let bad = |what: &str| Err(format!("{}: {what}.", p.label));
        if v.is_null() || v.as_array().is_some_and(Vec::is_empty) {
            if p.optional {
                continue;
            }
            return bad("podaj wartość");
        }
        let v = match p.kind {
            Kind::Number { min, max } => {
                let n = match &v {
                    Value::String(s) => s.trim().replace(',', ".").parse().ok(),
                    v => v.as_f64(),
                };
                let Some(n) = n.filter(|n: &f64| n.is_finite()) else {
                    return bad("to nie jest liczba");
                };
                if min.is_some_and(|m| n < m) {
                    return bad(&format!("najmniej {}", min.unwrap_or(0.0)));
                }
                if max.is_some_and(|m| n > m) {
                    return bad(&format!("najwyżej {}", max.unwrap_or(0.0)));
                }
                json!(n)
            }
            Kind::Choice(o) => match v.as_str() {
                Some(s) if o.iter().any(|(k, _)| *k == s) => v,
                _ => return bad(&format!("do wyboru {}", names(o))),
            },
            Kind::Choices(o) => {
                let list = texts(&v);
                if list.is_empty() || !list.iter().all(|s| o.iter().any(|(k, _)| k == s)) {
                    return bad(&format!("do wyboru {}", names(o)));
                }
                json!(list)
            }
            Kind::Bool => match &v {
                Value::Bool(_) => v,
                Value::String(s) if matches!(s.as_str(), "tak" | "true" | "1") => json!(true),
                Value::String(s) if matches!(s.as_str(), "nie" | "false" | "0") => json!(false),
                _ => return bad("do wyboru tak albo nie"),
            },
            Kind::Fields { .. } => json!(texts(&v)),
            Kind::Crs => {
                let code = match &v {
                    Value::String(s) => s
                        .trim()
                        .to_ascii_uppercase()
                        .trim_start_matches("EPSG:")
                        .parse()
                        .ok(),
                    v => v.as_u64(),
                };
                match code.filter(|c| (1..=u64::from(u32::MAX)).contains(c)) {
                    Some(c) => json!(c),
                    None => return bad("to nie jest kod EPSG"),
                }
            }
            _ => match v.as_str() {
                Some(_) => v,
                None => return bad("to nie jest tekst"),
            },
        };
        out.insert(p.name.into(), v);
    }
    Ok(Value::Object(out))
}

fn names(o: Options) -> String {
    o.iter().map(|(k, _)| *k).collect::<Vec<_>>().join(", ")
}

/// Lista tekstów z tablicy albo z jednego tekstu rozdzielonego przecinkami (wiersz poleceń).
fn texts(v: &Value) -> Vec<String> {
    match v {
        Value::Array(a) => a
            .iter()
            .filter_map(|x| x.as_str().map(str::to_string))
            .collect(),
        Value::String(s) => s
            .split(',')
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}
