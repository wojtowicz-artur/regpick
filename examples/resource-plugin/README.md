# Jeden promień w JSON i CSS

Przykład wymaga Regpick od wersji 0.44.0 i Node.js od 22.13. Funkcja
`defineResource` jest eksperymentalna.

Projekt włącza [lokalną wtyczkę](radius.mjs) i wskazuje po jednym dozwolonym
pliku w [konfiguracji](regpick.config.json). Wtyczka przyjmuje liczbę całkowitą
od 0 do 64 i zwraca wymagania dla `/theme/radius` oraz `:root --radius`.
Kod wtyczki działa z uprawnieniami procesu Node.js. Przed włączeniem modułu
sprawdź jego źródło.

## Uruchom w osobnym katalogu

W katalogu głównym repozytorium wykonaj w Bashu poniższe polecenia.

```bash
app=$(mktemp -d)
cp examples/resource-plugin/* "$app/"
cd "$app"
npm init -y
npm install --save-dev --save-exact regpick@0.44.0
cli="$PWD/node_modules/regpick/bin/regpick.js"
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

## Test kontraktu w wersji rozwojowej

Po zbudowaniu tej gałęzi uruchom w katalogu głównym repozytorium
`node examples/plugin-contracts.mjs`. Skrypt testuje źródło, transformację
i definicję promienia. Sprawdza też odrzucenie ujemnego promienia.
Narzędzia testowe wykonują kod wtyczki dwukrotnie. Używaj zaufanego kodu
i danych testowych. Wydanie npm 0.44.0 nie zawiera tych narzędzi.
