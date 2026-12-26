//! Systemowy magazyn haseł: Menedżer poświadczeń (Windows), Secret Service (Linux), pęk kluczy (macOS).
//! `service` rozdziela hasła do baz danych i do poprawek RTK.

#[cfg(not(target_os = "android"))]
mod store {
    use keyring::{Entry, Error};

    fn entry(service: &str, key: &str) -> Result<Entry, String> {
        Entry::new(service, key).map_err(|e| e.to_string())
    }
    pub fn read(service: &str, key: &str) -> Option<String> {
        entry(service, key).ok()?.get_password().ok()
    }
    pub fn write(service: &str, key: &str, password: &str) -> Result<(), String> {
        entry(service, key)?
            .set_password(password)
            .map_err(|e| e.to_string())
    }
    pub fn remove(service: &str, key: &str) -> Result<(), String> {
        match entry(service, key)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}
#[cfg(target_os = "android")]
mod store {
    pub fn read(_: &str, _: &str) -> Option<String> {
        None
    }
    pub fn write(_: &str, _: &str, _: &str) -> Result<(), String> {
        Err("brak magazynu haseł".into())
    }
    pub fn remove(_: &str, _: &str) -> Result<(), String> {
        Ok(())
    }
}
pub use store::{read, remove, write};
