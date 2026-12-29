# Mi colección de Magic

Web para escanear cartas con el móvil y guardarlas en una tabla.

## Publicarla (necesario: la cámara solo funciona con HTTPS)

Sube esta carpeta tal cual a cualquier alojamiento estático (GitHub Pages, Netlify, Cloudflare Pages)
y abre la dirección en el móvil. No hay servidor ni compilación.

Para probarla en el ordenador: `python3 -m http.server` y abre http://localhost:8000.

## Instalarla en el móvil o la tablet

Abre la dirección publicada y:

- **Android (Chrome):** menú ⋮ → «Instalar aplicación» o «Añadir a pantalla de inicio».
- **iPhone / iPad (Safari):** botón Compartir → «Añadir a pantalla de inicio».

Instala primero y escanea desde el icono: en iPhone y iPad la app instalada guarda sus datos aparte de Safari.
Las cartas en español e inglés se reconocen con la lista incluida en la app (`vendor/cards.json`); para otros idiomas y cartas
más nuevas que la lista hace falta conexión. Para actualizarla: `node tools/names.js` y sube el número de `cards.json?v=` en `app.js`.

## Uso

- Pon la carta dentro del marco; no hace falta encajarla ni que esté recta. La línea amarilla indica que la ha encontrado,
  y se pone verde (con un pitido) al añadirla.
- **Cartas desde 2015 aprox.**: se añaden solas por su código de edición, número e idioma.
- **Cartas antiguas**: se identifican por el nombre y la edición es aproximada (aparece con «≈» en la tabla).
  Marca «Precisar la edición» si quieres que la busque y te pregunte cuando dude; va más despacio.
- **Enfoque (Android)**: toca la carta para enfocar. Si se ve borrosa, aleja el móvil y sube el zoom; con «Cambiar cámara» eliges otra lente.
- **Manual**: `m21 123` o el nombre.
- Marca **Foil** antes de escanear las brillantes.
- Para añadir otra copia igual, retira la carta y vuelve a ponerla, o pulsa **+1**.

## Barajas

- **Barajas → «Crear una baraja con ellas»** mete en una baraja todas las cartas que aún no tienen.
- **+ Nueva** (en Escanear) guía el escaneo de una baraja: primero el comandante, que le da nombre, y después el resto,
  con la cuenta sobre 100 y aviso si una carta se repite. Al terminar, anota las tierras básicas y pasa a la siguiente.
- En **Escanear**, «Guardar en» elige a qué baraja van las cartas nuevas.
- En **Colección** puedes filtrar por baraja, mover de golpe las cartas mostradas o repartir las copias de una
  carta tocando su columna «Baraja» (ahí también se marca el comandante).
- **Elegir comandante**, en cada baraja, ofrece sus criaturas legendarias. Si la baraja se llama como una de ellas, se marca sola.
- **Copiar lista** copia la baraja como texto, para compartirla o pegarla en otra web.
- **Tierras básicas** anota las que no has escaneado: cuentan para el total de la baraja, no para la colección.
- Eliminar una baraja no borra cartas: vuelven a «Sin baraja».

## Guardar en la nube

En **Colección → Guardar en la nube** la app puede guardar la colección en un repositorio privado de tu GitHub (`coleccion.json`),
y compartirla entre el móvil y la tablet. Hace falta una clave *fine-grained* limitada a ese repositorio, con «Contents: Read and write».
La clave se queda en el dispositivo y no entra en las copias. Si dos dispositivos cambian a la vez, la app pregunta con cuál quedarse;
la otra versión sigue en el historial del repositorio.

## Diario del escáner

Con la nube conectada, guarda en `diario/` de tu repositorio privado, por cada carta, cuánto tardó, los intentos y los textos leídos,
además del modelo del móvil y los ajustes de la cámara. **No guarda fotos.** Se apaga en «Guardar en la nube», y al apagarlo se borra del dispositivo.

Las lecturas poco claras y las cartas de otro color que la baraja avisan al momento y quedan en **Colección → ⚠ Por revisar**.

## Tus datos

Si no conectas la nube, se guardan solo en el navegador del móvil. **Usa «Guardar copia» a menudo**: borrar los datos
del navegador borra la colección.

Datos de cartas de [Scryfall](https://scryfall.com). OCR con [Tesseract.js](https://github.com/naptha/tesseract.js).
Proyecto no afiliado a Wizards of the Coast.
