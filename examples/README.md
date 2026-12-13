# Przykładowe rejestry Regpick

[Przykład wtyczki zasobów](resource-plugin/) pokazuje, jak wspólnie zmieniać
wartość w JSON i zmienną CSS oraz jak wycofać te zmiany.

Oba poniższe rejestry działają lokalnie. Polecenia uruchom w katalogu głównym
repozytorium po `npm ci` i `npm run build`. Korzystają z bieżącej wersji kodu.

## Sprawdź rejestr i plan instalacji

```bash
node bin/regpick.js list ./examples/simple-utils-registry
node bin/regpick.js validate ./examples/complex-ui-registry --json
node bin/regpick.js add ./examples/complex-ui-registry button --diff
```

Podgląd pokazuje docelowe pliki i wymagane pakiety. Nie zapisuje zmian w projekcie.
Do instalacji w osobnym projekcie przekaż jego katalog przez `--cwd` oraz
bezwzględną ścieżkę do rejestru. W powłoce Bash możesz użyć `$PWD`.

```bash
node bin/regpick.js add "$PWD/examples/simple-utils-registry" format-date --cwd ../app --save-base
node bin/regpick.js status --cwd ../app
node bin/regpick.js update format-date --cwd ../app --merge --diff
```

Katalog `../app` powinien już istnieć. W tym przykładzie lockfile przechowuje
lokalną ścieżkę rejestru. Jeśli chcesz udostępnić projekt zespołowi, użyj
wspólnego adresu URL lub ścieżki względnej dostępnej dla pozostałych osób.

## Przegląd aktualizacji

- [Raport dla jednego projektu i sześciu przykładowych aplikacji](ci/README.md)
- [Pilotaż z trzema zespołami i lokalne obliczenie czasu przeglądu](pilot/README.md)

## Co zawierają przykłady

| Rejestr | Komponent | Zastosowanie |
| --- | --- | --- |
| `simple-utils-registry` | `format-date` | Formatowanie dat po polsku bez dodatkowych pakietów. |
| `simple-utils-registry` | `use-debounce` | Hook React zwracający wartość po zadanym opóźnieniu. |
| `complex-ui-registry` | `button` | Przycisk React z ikoną ładowania i opcją `asChild`. Klasy stylów korzystają z Tailwind CSS. |
| `complex-ui-registry` | `auth-form` | Formularz z walidacją przez Zod i React Hook Form. Lokalna funkcja demonstracyjna symuluje odpowiedź serwera bez wysyłania danych. |

## Sprawdź instalację z paczki

```bash
npm run test:package -- npm --examples
```

Test tworzy tymczasowy projekt poza repozytorium, instaluje komponenty
przez CLI z `npm pack`, uruchamia `doctor` i kompiluje kod z rygorystycznymi
ustawieniami TypeScript. Pobranie zależności wymaga połączenia z npm.
