//! Rejestr narzędzi: nazwy, opisy i parametry. Z tego opisu powstaje formularz w programie, pomoc wiersza
//! poleceń i schemat narzędzi MCP, a [`check`] sprawdza argumenty tak samo dla każdego z nich.

use serde_json::{json, Map, Value};

/// Rodzaj geometrii, którego wymaga parametr warstwy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    Any,
    Polygon,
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
const OTHER: Param = Param::new("druga", "Druga warstwa", Kind::Layer(Shape::Any));
const MASK: Param = Param::new("maska", "Warstwa obszaru", Kind::Layer(Shape::Polygon));
const RASTER: Param = Param::new("raster", "Raster", Kind::Raster);
const BAND: Param = Param::new(
    "kanal",
    "Kanał",
    Kind::Number {
        min: Some(1.0),
        max: None,
    },
)
.or("1");
const SLIVERS: Param = Param::new("skrawki", "Pomiń części mniejsze niż [m²]", positive())
    .or("0.01")
    .help("Granice, które prawie się pokrywają, zostawiają wąskie skrawki.");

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
            RASTER,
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
                Shape::Any => "any", Shape::Polygon => "polygon", Shape::Point => "point"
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
