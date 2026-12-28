let last = 0

/**
 * Numer zadania dla komend Tauri, które można przerwać (`engine_cancel`). Rust trzyma wszystkie zadania
 * w jednej mapie, więc numeracja jest wspólna: osobne liczniki pozwalały przerwać cudze zadanie.
 */
export const nextJob = () => ++last
