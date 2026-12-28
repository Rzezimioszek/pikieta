use super::*;

struct Row(Vec<(&'static str, Val)>, Vec<String>);
impl Item for Row {
    fn field(&self, k: usize) -> Val {
        let name = &self.1[k];
        let hit = self.0.iter().find(|(n, _)| n == name);
        hit.map_or(Val::Null, |(_, v)| v.clone())
    }
    fn special(&self, s: Special) -> Val {
        Val::Num(match s {
            Special::Id => 7.0,
            Special::Area => 1234.5,
            _ => 10.0,
        })
    }
}

fn ev(text: &str) -> Val {
    let e = Expr::parse(text).unwrap_or_else(|m| panic!("{text}: {m}"));
    let row = Row(
        vec![
            ("nazwa", Val::Text("Łąka".into())),
            ("pow", Val::Num(12.5)),
            ("kod", Val::Text("007".into())),
            ("tekstowa", Val::Text("3,5".into())),
            ("pole z spacją", Val::Num(4.0)),
            ("puste", Val::Null),
        ],
        e.fields.clone(),
    );
    e.eval(&row)
}
fn num(t: &str) -> f64 {
    match ev(t) {
        Val::Num(v) => v,
        v => panic!("{t}: {v:?}"),
    }
}
fn text(t: &str) -> String {
    ev(t).show()
}
fn yes(t: &str) -> Option<bool> {
    ev(t).truth()
}

#[test]
fn arithmetic_and_precedence() {
    assert_eq!(num("2 + 3 * 4 - 1"), 13.0);
    assert_eq!(num("(2 + 3) * 4"), 20.0);
    assert_eq!(num("-2 ^ 2"), -4.0);
    assert_eq!(num("2 ^ -1"), 0.5);
    assert_eq!(num("7 % 4 + 1.5e1"), 18.0);
    assert_eq!(num("\"pow\" * 2"), 25.0);
    assert_eq!(num("pow + \"pole z spacją\""), 16.5);
    assert_eq!(num("tekstowa * 2"), 7.0);
    assert_eq!(ev("1 / 0"), Val::Null);
    assert_eq!(num("$area / 10000 * 0 + $id"), 7.0);
    assert!((num("sin(radians(30)) + cos(pi()) + degrees(atan2(1, 1))") - 44.5).abs() < 1e-12);
    assert!((num("degrees(asin(1) + acos(1) + atan(0)) + tan(0)") - 90.0).abs() < 1e-12);
    assert_eq!(ev("asin(2)"), Val::Null);
    assert_eq!(num("$azimuth"), 10.0);
}

#[test]
fn logic_with_missing_values() {
    assert_eq!(yes("pow > 10 AND nazwa = 'Łąka'"), Some(true));
    assert_eq!(yes("puste = 1"), None);
    assert_eq!(yes("puste = 1 OR pow > 1"), Some(true));
    assert_eq!(yes("puste = 1 AND pow < 1"), Some(false));
    assert_eq!(yes("NOT puste = 1"), None);
    assert_eq!(yes("puste IS NULL"), Some(true));
    assert_eq!(yes("pow is not null"), Some(true));
    assert_eq!(yes("nie_ma IS NULL"), Some(true));
    assert_eq!(yes("nazwa in ('Las', 'Łąka')"), Some(true));
    assert_eq!(yes("nazwa NOT IN ('Las')"), Some(true));
    assert_eq!(yes("nazwa in ('Las', NULL)"), None);
    assert_eq!(yes("pow BETWEEN 12 AND 13 AND true"), Some(true));
    assert_eq!(yes("pow not between 12 and 13"), Some(false));
}

#[test]
fn codes_are_not_numbers() {
    assert_eq!(yes("kod = '007'"), Some(true));
    assert_eq!(yes("kod = '7'"), Some(false));
    assert_eq!(yes("kod = 7"), Some(true));
    assert_eq!(yes("'10' > '9'"), Some(true));
}

#[test]
fn patterns() {
    assert_eq!(yes("nazwa like 'Ł%'"), Some(true));
    assert_eq!(yes("nazwa like 'ł%'"), Some(false));
    assert_eq!(yes("nazwa ilike 'łĄ__'"), Some(true));
    assert_eq!(yes("nazwa not like '%x%'"), Some(true));
    assert_eq!(yes("'50%' like '50\\\\%'"), Some(true));
    assert_eq!(yes("'505' like '50\\\\%'"), Some(false));
    assert_eq!(
        yes("'aaaaaaaaaaaaaaaaaaaaaaaaaaaaab' like '%a%a%a%a%a%a%a%a%c'"),
        Some(false)
    );
}

#[test]
fn functions_and_case() {
    assert_eq!(text("upper(left(nazwa, 2)) || '-' || round(pow)"), "ŁĄ-13");
    assert_eq!(num("round(2.675, 2)"), 2.68);
    assert_eq!(num("round(-2.5)"), -3.0);
    assert_eq!(num("round(1234.5, -2)"), 1200.0);
    assert_eq!(text("coalesce(puste, 'brak')"), "brak");
    assert_eq!(text("concat('a', puste, 1.5)"), "a1.5");
    assert_eq!(ev("'a' || puste"), Val::Null);
    assert_eq!(
        text("CASE WHEN pow > 100 THEN 'duża' WHEN pow > 10 THEN 'średnia' ELSE 'mała' END"),
        "średnia"
    );
    assert_eq!(ev("case when false then 1 end"), Val::Null);
    assert_eq!(text("if(pow > 10, 'tak', 'nie')"), "tak");
    assert_eq!(text("substr('Kowalski', 2, 3)"), "owa");
    assert_eq!(text("substr('Kowalski', -3)"), "ski");
    assert_eq!(text("lpad(5, 3, '0')"), "005");
    assert_eq!(num("strpos(nazwa, 'k')"), 3.0);
    assert_eq!(num("max(1, puste, 3)"), 3.0);
    assert_eq!(
        text("format_number(-1234567.891, 1)"),
        "-1\u{202f}234\u{202f}567.9"
    );
    assert_eq!(text("'to jest ''cytat'''"), "to jest 'cytat'");
    assert_eq!(text("1 -- uwaga\n + 1"), "2");
}

#[test]
fn errors_say_what_is_wrong() {
    let bad = |t: &str, w: &str| {
        let e = Expr::parse(t).expect_err(t);
        assert!(e.contains(w), "{t}: {e}");
    };
    bad("", "Puste");
    bad("1 +", "urywa");
    bad("(1", "Brakuje „)”");
    bad("nieznana(1)", "Nieznana funkcja");
    bad("round()", "argumentów");
    bad("'abc", "cudzysłowu");
    bad("1 2", "Nieoczekiwane");
    bad("a ; b", "znak „;”");
    bad("case when 1 then 2", "END");
    bad(&"(".repeat(5000), "zagnieżdżone");
    bad("$foo", "zmienna");
    // Przypadkowe znaki wielobajtowe nie mogą przerwać programu.
    for t in ["ą", "'ą", "\"ąę\" = 'ź'", "ż(", "1ą", ".ą", "🙂"] {
        let _ = Expr::parse(t);
    }
    assert!(!Expr::parse("a = 1").unwrap().uses_geometry());
    assert!(Expr::parse("round($area, 1)").unwrap().uses_geometry());
}
