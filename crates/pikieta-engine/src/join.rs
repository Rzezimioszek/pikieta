//! Pola dołączone z innej warstwy po wspólnej wartości. Dokument się nie zmienia: styl, etykiety, filtr, zaznaczanie,
//! kalkulator i tabela widzą je za polami własnymi. Druga warstwa bywa w innym silniku (w przeglądarce GML ma osobny
//! moduł), więc jej wartości przychodzą w poleceniu `join`, a podaje je `lookup`.

use std::cell::OnceCell;
use std::collections::HashMap;

use pikieta_expr::Val;
use serde_json::{json, Value};

use crate::look::{Rec, Rows};

pub(crate) struct Join {
    class: String,
    /// Pole tej warstwy, po którym szuka się wiersza.
    key: String,
    names: Vec<String>,
    rows: Vec<Vec<Val>>,
    /// Wiersz dla klucza.
    at: HashMap<String, usize>,
}

/// Klucz złączenia: ta sama zasada co w porównaniach wyrażeń, czyli 5, „5” i „5,0” to jedno, a „005” to inny kod.
fn key(v: &Val) -> Option<String> {
    let s = v.show();
    let t = s.trim();
    let code = t.len() > 1 && t.starts_with('0') && !t.starts_with("0.") && !t.starts_with("0,");
    // Dłuższe numery nie mieszczą się dokładnie w liczbie zmiennoprzecinkowej.
    let k = match v.num() {
        Some(n) if !code && t.len() <= 15 => n.to_string(),
        _ => t.to_string(),
    };
    (!k.is_empty()).then_some(k)
}

fn to_json(v: Val) -> Value {
    match v {
        Val::Null => Value::Null,
        Val::Num(x) => json!(x),
        Val::Text(s) => json!(s),
        Val::Bool(b) => json!(b),
    }
}

fn from_json(v: &Value) -> Val {
    match v {
        Value::Bool(b) => Val::Bool(*b),
        Value::String(s) => Val::Text(s.clone()),
        v => v.as_f64().map_or(Val::Null, Val::Num),
    }
}

fn place(columns: &[String], name: &str) -> Result<usize, String> {
    let k = columns.iter().position(|c| c == name);
    k.ok_or_else(|| format!("Warstwa nie ma pola {name}."))
}

/// Wartości pól `fields` według wartości pola `by`: `[klucz, wartości]`; przy powtórzeniach pierwszy obiekt.
pub(crate) fn lookup(
    d: &mut dyn Rows,
    class: &str,
    by: &str,
    fields: &[String],
) -> Result<Value, String> {
    let columns = d.columns(class)?;
    let by = place(&columns, by)?;
    let at: Vec<usize> = fields
        .iter()
        .map(|f| place(&columns, f))
        .collect::<Result<_, _>>()?;
    let (mut seen, mut rows, mut repeated) = (HashMap::<String, usize>::new(), Vec::new(), 0);
    d.each(class, None, None, &mut |r| {
        let Some(k) = key(&(r.value)(by)) else {
            return Ok(());
        };
        if seen.contains_key(&k) {
            repeated += 1;
            return Ok(());
        }
        let list: Vec<Value> = at.iter().map(|&i| to_json((r.value)(i))).collect();
        rows.push(json!([k, list]));
        seen.insert(k, 0);
        Ok(())
    })?;
    Ok(json!({ "rows": rows, "repeated": repeated }))
}

impl Join {
    pub(crate) fn read(v: &Value) -> Result<Self, String> {
        let text = |k: &str| {
            let t = v[k].as_str().map(str::to_string);
            t.ok_or_else(|| format!("brak argumentu {k}"))
        };
        let list = |k: &str| v[k].as_array().into_iter().flatten();
        let (mut rows, mut at) = (Vec::new(), HashMap::new());
        for r in list("rows") {
            if let (Some(k), Some(v)) = (r[0].as_str(), r[1].as_array()) {
                at.insert(k.to_string(), rows.len());
                rows.push(v.iter().map(from_json).collect());
            }
        }
        Ok(Join {
            class: text("class")?,
            key: text("key")?,
            names: list("names")
                .filter_map(|n| n.as_str().map(str::to_string))
                .collect(),
            rows,
            at,
        })
    }

    /// Ile obiektów klasy ma wiersz w dołączonej warstwie i ile jest ich razem.
    pub(crate) fn matched(&self, d: &mut dyn Rows) -> Result<[usize; 2], String> {
        let by = place(&d.columns(&self.class)?, &self.key)?;
        let mut n = [0, 0];
        d.each(&self.class, None, None, &mut |r| {
            n[1] += 1;
            n[0] += usize::from(key(&(r.value)(by)).is_some_and(|k| self.at.contains_key(&k)));
            Ok(())
        })?;
        Ok(n)
    }
}

/// Dokument razem z dołączonymi polami.
pub(crate) struct With<'a> {
    pub(crate) rows: &'a mut dyn Rows,
    pub(crate) joins: &'a [Join],
}

impl With<'_> {
    fn of(&self, class: &str) -> Vec<&Join> {
        self.joins.iter().filter(|j| j.class == class).collect()
    }

    /// Nazwy dołączonych pól i czy wszystkie ich wartości są liczbami.
    pub(crate) fn added(&self, class: &str) -> Vec<(&str, bool)> {
        let mut out = Vec::new();
        for j in self.of(class) {
            for (i, n) in j.names.iter().enumerate() {
                let mut some = false;
                let numbers = j.rows.iter().all(|r| match r.get(i) {
                    Some(Val::Num(_)) => {
                        some = true;
                        true
                    }
                    None | Some(Val::Null) => true,
                    _ => false,
                });
                out.push((n.as_str(), numbers && some));
            }
        }
        out
    }

    /// Dołączone wartości obiektów jako teksty; `only`: rosnące numery.
    pub(crate) fn texts(
        &mut self,
        class: &str,
        only: Option<&[usize]>,
    ) -> Result<Vec<(usize, Vec<String>)>, String> {
        let own = self.rows.columns(class)?.len();
        let n: usize = self.of(class).iter().map(|j| j.names.len()).sum();
        let mut out = Vec::new();
        self.each(class, None, only, &mut |r| {
            out.push((r.n, (own..own + n).map(|k| (r.value)(k).show()).collect()));
            Ok(())
        })?;
        Ok(out)
    }

    /// Klasy, które mają dołączone pola.
    pub(crate) fn classes(&self) -> Vec<String> {
        let mut c: Vec<String> = self.joins.iter().map(|j| j.class.clone()).collect();
        c.sort_unstable();
        c.dedup();
        c
    }
}

impl Rows for With<'_> {
    fn count(&self) -> usize {
        self.rows.count()
    }

    fn id(&self, n: usize) -> String {
        self.rows.id(n)
    }

    fn columns(&mut self, class: &str) -> Result<Vec<String>, String> {
        let mut c = self.rows.columns(class)?;
        c.extend(self.of(class).iter().flat_map(|j| j.names.clone()));
        Ok(c)
    }

    fn each(
        &mut self,
        class: &str,
        measure: Option<u32>,
        only: Option<&[usize]>,
        f: &mut dyn FnMut(&Rec) -> Result<(), String>,
    ) -> Result<(), String> {
        let joins: Vec<&Join> = self.joins.iter().filter(|j| j.class == class).collect();
        if joins.is_empty() {
            return self.rows.each(class, measure, only, f);
        }
        let columns = self.rows.columns(class)?;
        // Dołączona kolumna: numer złączenia i pozycja w nim.
        let mut added = Vec::new();
        for (j, x) in joins.iter().enumerate() {
            added.extend((0..x.names.len()).map(|i| (j, i)));
        }
        let keys: Vec<Option<usize>> = joins
            .iter()
            .map(|j| columns.iter().position(|c| *c == j.key))
            .collect();
        self.rows.each(class, measure, only, &mut |r| {
            let found: Vec<OnceCell<Option<&Vec<Val>>>> =
                joins.iter().map(|_| OnceCell::new()).collect();
            f(&Rec {
                n: r.n,
                measure: r.measure,
                value: &|k| {
                    let Some(k) = k.checked_sub(columns.len()) else {
                        return (r.value)(k);
                    };
                    let Some(&(j, i)) = added.get(k) else {
                        return Val::Null;
                    };
                    let row = found[j].get_or_init(|| {
                        let k = key(&(r.value)(keys[j]?))?;
                        joins[j].rows.get(*joins[j].at.get(&k)?)
                    });
                    row.and_then(|v| v.get(i)).cloned().unwrap_or_default()
                },
            })
        })
    }
}
