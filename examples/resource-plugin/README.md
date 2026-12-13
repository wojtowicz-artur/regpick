# Jeden promień w JSON i CSS

Przykład wymaga wersji rozwojowej Regpick z `defineResource` i Node.js od
22.13. Wydanie 0.43.0 nie zawiera tej funkcji.

Projekt włącza [lokalną wtyczkę](radius.mjs) i wskazuje po jednym dozwolonym
pliku w [konfiguracji](regpick.config.json). Wtyczka przyjmuje liczbę całkowitą
od 0 do 64 i zwraca wymagania dla `/theme/radius` oraz `:root --radius`.
Kod wtyczki działa z uprawnieniami procesu Node.js. Przed włączeniem modułu
sprawdź jego źródło.

## Uruchom w osobnym katalogu

Po `npm ci` i `npm run build` w katalogu głównym repozytorium wykonaj w Bashu
poniższe polecenia. Jeśli masz archiwum preview, możesz też skopiować zawartość
tego przykładu do nowego projektu, zainstalować w nim archiwum i ustawić
`cli="$PWD/node_modules/regpick/bin/regpick.js"` zamiast używać kodu repozytorium.

```bash
cli="$PWD/bin/regpick.js"
app=$(mktemp -d)
cp examples/resource-plugin/* "$app/"
cd "$app"
node "$cli" validate ./registry.json --offline
node "$cli" add ./registry.json button card --offline --diff
node "$cli" add ./registry.json button card --offline --yes
cat tokens.json theme.css
```

Po instalacji JSON zawiera liczbę `8`, a arkusz deklarację `--radius: 8px;`.
Obie wartości mają dwóch właścicieli. Zmień promień w obu pozycjach rejestru.

```bash
node -e 'const r = require("./registry.json"); for (const item of r.items) item.resources[0].value = 12; require("node:fs").writeFileSync("registry.json", JSON.stringify(r))'
node "$cli" update button --offline --diff
```

Ostatnie polecenie powinno zgłosić konflikt. Komponent `card` nadal wymaga
promienia 8. Obejrzyj plan dla obu komponentów i zastosuj go po sprawdzeniu.

```bash
node "$cli" update --offline --diff --json > plan.json
cat plan.json
node "$cli" update --offline --yes --expect-plan "$(node -p 'require("./plan.json").planId')"
node "$cli" remove button --yes
cat tokens.json theme.css
node "$cli" remove card --yes
cat tokens.json theme.css
```

Po usunięciu `button` promień pozostaje równy 12. Po usunięciu `card` oba
pliki odzyskują pierwotną zawartość. Jeśli ręcznie zmienisz wartość, Regpick
zachowa lokalną zmianę. Plików z przykładu używa również `npm run test:package`.
