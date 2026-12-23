// English for the Spanish messages returned by the Rust crates (core, history, wasm and desktop).
// Keys are the exact Rust string literals; values use positional placeholders ({1}, {2}...).
export default {
  "icono desconocido": "unknown icon",
  // carpinote-core
  "cadena JSON incompleta": "incomplete JSON string",
  "meta.json demasiado anidado": "meta.json is nested too deeply",
  "valor JSON incompleto": "incomplete JSON value",
  "objeto JSON incompleto": "incomplete JSON object",
  "clave JSON inválida": "invalid JSON key",
  "falta ':' en meta.json": "missing ':' in meta.json",
  "separador JSON inválido": "invalid JSON separator",
  "arreglo JSON incompleto": "incomplete JSON array",
  "demasiado anidado": "nested too deeply",
  "meta.json inválido: {e}": "invalid meta.json: {1}",
  "la nota usa una versión más nueva ({version}) y esta versión de carpinote no puede guardarla":
    "the note uses a newer version ({1}) and this version of carpinote cannot save it",
  "doc.json demasiado anidado": "doc.json is nested too deeply",
  "la entrada {} produce más bytes que el tamaño declarado en el zip":
    "archive entry {1} produces more bytes than the size declared in the zip",
  "la entrada {name} no coincide con el tamaño declarado en el zip ({message})":
    "archive entry {1} does not match the size declared in the zip ({2})",
  "versión JSON inválida": "invalid JSON version",
  "falta ':' en objeto JSON": "missing ':' in JSON object",
  "versión duplicada": "duplicate version",
  "coma final en objeto JSON": "trailing comma in JSON object",
  "JSON vacío": "empty JSON",
  "arreglo en la raíz no compatible con la sonda de versión":
    "root array not supported by the version probe",
  "ruta insegura dentro de la nota: {name}": "unsafe path inside the note: {1}",
  "la nota no es un zip válido: {e}": "the note is not a valid zip: {1}",
  "la nota está vacía": "the note is empty",
  "la entrada {name} no es un adjunto": "archive entry {1} is not an attachment",
  "la entrada {name} no es el historial": "archive entry {1} is not the history",
  "nombre de imagen inválido: {}": "invalid image name: {1}",
  "nombre de destino repetido: {}": "duplicate destination name: {1}",
  "no hay memoria suficiente para empaquetar la nota": "not enough memory to pack the note",
  "literal JSON incompleto": "incomplete JSON literal",
  "literal JSON inválido": "invalid JSON literal",
  "número JSON inválido": "invalid JSON number",
  "datos extra en JSON": "extra data in JSON",
  "valor JSON inválido": "invalid JSON value",
  "JSON demasiado anidado": "JSON nested too deeply",
  "coma final en arreglo JSON": "trailing comma in JSON array",
  "escape unicode inválido": "invalid unicode escape",
  "UTF-8 inválido en cadena JSON": "invalid UTF-8 in JSON string",
  "surrogate alto sin bajo en JSON": "high surrogate without low surrogate in JSON",
  "surrogate inválido en JSON": "invalid surrogate in JSON",
  "surrogate suelto en JSON": "lone surrogate in JSON",
  "escape JSON inválido": "invalid JSON escape",
  "carácter de control en cadena JSON": "control character in JSON string",
  "El archivo {name} supera el umbral de {} MB para su tipo.":
    "The file {1} exceeds the {2} MB threshold for its type.",
  "La nota necesita unos {} MB de memoria para abrirse y hay {} MB libres.":
    "The note needs about {1} MB of memory to open and {2} MB are free.",
  "La nota comprimida supera el umbral de {} MB.": "The compressed note exceeds the {1} MB threshold.",
  "La nota descomprimida supera el umbral de {} MB.": "The uncompressed note exceeds the {1} MB threshold.",
  "El historial supera el umbral de {} MB y se conserva sin recortar.":
    "The history exceeds the {1} MB threshold and is kept without trimming.",
  "doc.json muy grande: no se escaneó para contar adjuntos.":
    "doc.json is too large: it was not scanned to count attachments.",
  "La nota tiene más de {MAX_ASSETS} adjuntos ({chips}).": "The note has more than {1} attachments ({2}).",
  "La nota tiene más de {} archivos en assets ({asset_count}).":
    "The note has more than {1} files in assets ({2}).",
  "La nota tiene una ratio de compresión superior a {MAX_COMPRESSION_RATIO}:1.":
    "The note has a compression ratio above {1}:1.",
  "historial inválido: ruta no UTF-8": "invalid history: non-UTF-8 path",
  "historial inválido: {path} no es un archivo regular": "invalid history: {1} is not a regular file",
  "historial inválido: assets no es un árbol válido": "invalid history: assets is not a valid tree",
  "historial inválido: nombre de asset no permitido ({path})":
    "invalid history: asset name not allowed ({1})",
  "historial inválido: entrada no permitida ({path})": "invalid history: entry not allowed ({1})",
  "historial inválido: assets duplicado": "invalid history: duplicate assets",
  "historial inválido: faltan archivos de la nota": "invalid history: note files are missing",

  // carpinote-history
  "historial inválido: cabecera de bundle truncada": "invalid history: truncated bundle header",
  "historial inválido: versión de bundle no soportada": "invalid history: unsupported bundle version",
  "historial inválido: el historial no es un bundle git v2":
    "invalid history: the history is not a git v2 bundle",
  "historial inválido: el bundle requiere prerrequisitos y no se puede importar":
    "invalid history: the bundle requires prerequisites and cannot be imported",
  "historial inválido: capacidad de bundle no soportada":
    "invalid history: unsupported bundle capability",
  "historial inválido: línea de referencia de bundle inválida":
    "invalid history: invalid bundle reference line",
  "historial inválido: referencia de bundle inválida": "invalid history: invalid bundle reference",
  "historial inválido: referencia de bundle duplicada": "invalid history: duplicate bundle reference",
  "historial inválido: el bundle no tiene referencias": "invalid history: the bundle has no references",
  "historial inválido: el bundle no tiene pack": "invalid history: the bundle has no pack",
  "El historial tiene más de 20 000 objetos ({}) y se conserva sin recortar.":
    "The history has more than 20,000 objects ({1}) and is kept without trimming.",
  "El historial descomprimido supera el umbral de {} MB y se conserva sin recortar.":
    "The uncompressed history exceeds the {1} MB threshold and is kept without trimming.",
  "carpinote-history solo existe en hosts nativos; el build web no compila historial":
    "carpinote-history only exists on native hosts; the web build does not compile history",
  "historial inválido: no se pudo calcular el id de un objeto ({error})":
    "invalid history: could not compute an object id ({1})",
  "identificador de objeto inválido": "invalid object identifier",
  "historial inválido: identidad de commit malformada": "invalid history: malformed commit identity",
  "historial inválido: fecha de commit inválida": "invalid history: invalid commit date",
  "historial inválido: commit malformado": "invalid history: malformed commit",
  "historial inválido: commit con varios árboles": "invalid history: commit with multiple trees",
  "historial inválido: commit con varios autores": "invalid history: commit with multiple authors",
  "historial inválido: commit con varios committers": "invalid history: commit with multiple committers",
  "historial inválido: commit sin árbol": "invalid history: commit without a tree",
  "historial inválido: commit sin autor": "invalid history: commit without an author",
  "historial inválido: commit sin committer": "invalid history: commit without a committer",
  "historial inválido: modo de archivo no permitido": "invalid history: file mode not allowed",
  "historial inválido: entrada de árbol duplicada": "invalid history: duplicate tree entry",
  "historial inválido: árbol git fuera de orden": "invalid history: git tree out of order",
  "historial inválido: falta el objeto de {path}": "invalid history: missing object for {1}",
  "historial inválido: {label} no es un árbol": "invalid history: {1} is not a tree",
  "la raíz": "the root",
  "historial inválido: árbol git malformado ({error})": "invalid history: malformed git tree ({1})",
  "historial inválido: {label} no es un archivo regular":
    "invalid history: {1} is not a regular file",
  "historial inválido: entrada no permitida": "invalid history: entry not allowed",
  "historial inválido: falta el objeto de assets/{}": "invalid history: missing object for assets/{1}",
  "historial inválido: assets/{} no es un archivo regular":
    "invalid history: assets/{1} is not a regular file",
  "historial inválido: entrada de assets inválida": "invalid history: invalid assets entry",
  "historial inválido: pack truncado": "invalid history: truncated pack",
  "historial inválido: delta malformado": "invalid history: malformed delta",
  "historial inválido: delta con tamaño inválido": "invalid history: delta with invalid size",
  "historial inválido: datos comprimidos inválidos ({error})":
    "invalid history: invalid compressed data ({1})",
  "historial inválido: datos comprimidos inválidos": "invalid history: invalid compressed data",
  "historial inválido: tamaño descomprimido inválido":
    "invalid history: invalid uncompressed size",
  "historial inválido: el objeto produce más bytes que su tamaño declarado":
    "invalid history: the object produces more bytes than its declared size",
  "historial inválido: el objeto no coincide con su tamaño declarado":
    "invalid history: the object does not match its declared size",
  "historial inválido: cabecera de pack inválida": "invalid history: invalid pack header",
  "historial inválido: versión de pack no soportada ({version})":
    "invalid history: unsupported pack version ({1})",
  "el historial no entra en la memoria disponible: demasiados objetos":
    "the history does not fit in available memory: too many objects",
  "historial inválido: no se pudo verificar el checksum ({error})":
    "invalid history: could not verify the checksum ({1})",
  "historial inválido: no se pudo calcular el checksum ({error})":
    "invalid history: could not compute the checksum ({1})",
  "historial inválido: el pack tiene un checksum inválido":
    "invalid history: the pack has an invalid checksum",
  "memoria insuficiente para el historial": "not enough memory for the history",
  "historial inválido: entrada de pack malformada ({error})":
    "invalid history: malformed pack entry ({1})",
  "historial inválido: tamaño declarado demasiado grande":
    "invalid history: declared size too large",
  "el historial descomprimido supera el límite": "the uncompressed history exceeds the limit",
  "historial inválido: entrada de pack malformada": "invalid history: malformed pack entry",
  "historial inválido: tamaño comprimido inválido": "invalid history: invalid compressed size",
  "historial inválido: datos extra en el pack": "invalid history: extra data in the pack",
  "historial inválido: ciclo en los deltas": "invalid history: cycle in deltas",
  "historial inválido: delta fuera de rango": "invalid history: delta out of range",
  "historial inválido: delta inválido": "invalid history: invalid delta",
  "historial insuficiente: el historial no entra en la memoria disponible":
    "insufficient history: the history does not fit in available memory",
  "historial inválido: no se pudo decodificar el pack":
    "invalid history: could not decode the pack",
  "historial inválido: pack inválido ({error})": "invalid history: invalid pack ({1})",
  "historial inválido: delta OFS con base inválida": "invalid history: OFS delta with invalid base",
  "historial inválido: delta OFS con base inexistente":
    "invalid history: OFS delta with missing base",
  "historial inválido: delta sin base resuelta": "invalid history: delta without a resolved base",
  "historial inválido: cadena de deltas demasiado profunda":
    "invalid history: delta chain too deep",
  "historial inválido: entrada de pack inválida": "invalid history: invalid pack entry",
  "historial inválido: delta OFS sin base resuelta":
    "invalid history: OFS delta without a resolved base",
  "historial insuficiente: demasiado trabajo de deltas para la memoria disponible":
    "insufficient history: too much delta work for available memory",
  "historial inválido: objetos duplicados en el pack":
    "invalid history: duplicate objects in the pack",
  "historial inválido: ciclo o base inexistente en los deltas":
    "invalid history: cycle or missing base in deltas",
  "historial inválido: no se pudo comprimir un objeto ({error})":
    "invalid history: could not compress an object ({1})",
  "historial inválido: no se pudo escribir un objeto ({error})":
    "invalid history: could not write an object ({1})",
  "historial inválido: falta un objeto del historial": "invalid history: missing history object",
  "demasiados objetos en el historial": "too many objects in the history",
  "historial inválido: falta un commit del historial": "invalid history: missing history commit",
  "historial inválido: se esperaba un commit": "invalid history: expected a commit",
  "historial inválido: ciclo en los commits": "invalid history: cycle in commits",
  "historial inválido: el bundle no tiene main": "invalid history: the bundle has no main",
  "historial inválido: la referencia {label} no existe":
    "invalid history: reference {1} does not exist",
  "historial inválido: la referencia {label} no es un commit":
    "invalid history: reference {1} is not a commit",
  "historial inválido: la raíz del commit no es un árbol":
    "invalid history: the commit root is not a tree",
  "historial inválido: falta el árbol de un commit": "invalid history: missing tree for a commit",
  "historial inválido: un padre de commit no es commit":
    "invalid history: a commit parent is not a commit",
  "historial inválido: falta un commit padre": "invalid history: missing parent commit",
  "historial inválido: la raíz de un commit no es un árbol":
    "invalid history: the root of a commit is not a tree",
  "nombre de asset no permitido ({})": "asset name not allowed ({1})",
  "no se pudo serializar el meta del historial: {error}":
    "could not serialize history meta: {1}",
  "el adjunto {} no es un blob": "attachment {1} is not a blob",
  "falta el objeto del adjunto {}": "missing object for attachment {1}",
  "historial inválido: no hay commits que conservar": "invalid history: no commits to keep",
  "el historial debe conservar al menos un checkpoint":
    "the history must keep at least one checkpoint",
  "historial inválido: falta el archivo {path}": "invalid history: missing file {1}",
  "historial inválido: falta el árbol de la nota": "invalid history: missing note tree",
  "historial inválido: la raíz no es un árbol": "invalid history: the root is not a tree",
  "historial inválido: falta note.md": "invalid history: missing note.md",
  "historial inválido: falta doc.json": "invalid history: missing doc.json",
  "historial inválido: falta meta.json": "invalid history: missing meta.json",
  "historial inválido: falta el árbol de assets": "invalid history: missing assets tree",
  "checkpoint inválido": "invalid checkpoint",
  "checkpoint ambiguo": "ambiguous checkpoint",
  "el historial no tiene main": "the history has no main",
  "el checkpoint no está en el historial": "the checkpoint is not in the history",
  "el checkpoint no contiene {path}": "the checkpoint does not contain {1}",
  "el historial no entra en la memoria disponible":
    "the history does not fit in available memory",

  // carpinote-wasm
  "la nota no entra en la memoria del navegador": "the note does not fit in browser memory",
  "la nota supera el tamaño máximo de un búfer y no entra en la memoria del navegador":
    "the note exceeds the maximum buffer size and does not fit in browser memory",
  "datos de pack inválidos: {error}": "invalid pack data: {1}",
  "falta sourceVersion en los datos de pack": "missing sourceVersion in pack data",
  "falta clockMs en los datos de pack": "missing clockMs in pack data",
  "se esperaban {} adjuntos y se recibieron {}":
    "expected {1} attachments and received {2}",
  "umbrales anteriores inválidos: {error}": "invalid previous thresholds: {1}",
  "umbrales siguientes inválidos: {error}": "invalid next thresholds: {1}",
  "no se pudo serializar la respuesta: {error}": "could not serialize the response: {1}",
  "no se pudo convertir la respuesta a JS": "could not convert the response to JS",
  "cada adjunto de pack debe ser un Uint8Array":
    "each pack attachment must be a Uint8Array",
  "el historial de pack debe ser un Uint8Array": "the pack history must be a Uint8Array",

  // carpinote-desktop
  "no se pudo leer el archivo: {error}": "could not read the file: {1}",
  "no se pudo calcular la huella de la nota: {error}":
    "could not compute the note fingerprint: {1}",
  "no se puede leer {}: {error}": "cannot read {1}: {2}",
  "no es un archivo: {}": "not a file: {1}",
  "ruta inválida": "invalid path",
  "nombre de archivo inválido": "invalid file name",
  "no se puede escribir sobre una carpeta: {}": "cannot write over a folder: {1}",
  "no se puede crear la carpeta {}: {error}": "cannot create folder {1}: {2}",
  "no se puede crear el archivo temporal: {error}":
    "cannot create temporary file: {1}",
  "no se pudo escribir la nota: {error}": "could not write the note: {1}",
  "no se pudo sincronizar la nota: {error}": "could not sync the note: {1}",
  "no se pudieron fijar los permisos: {error}": "could not set permissions: {1}",
  "no se pudo reemplazar la nota: {error}": "could not replace the note: {1}",
  "ya existe: {}": "already exists: {1}",
  "la nota cambió en el disco desde que se abrió":
    "the note changed on disk since it was opened",
  "la nota ya no está en la ruta esperada": "the note is no longer at the expected path",
  "se esperaban bytes": "expected bytes",
  "falta el encabezado {key}": "missing header {1}",
  "nombre de adjunto inválido": "invalid attachment name",
  "URL inválida": "invalid URL",
  "solo se pueden abrir enlaces http, https o mailto":
    "only http, https or mailto links can be opened",
  "no se pudo abrir el enlace: {error}": "could not open the link: {1}",
  "no se pudo abrir la impresión: {error}": "could not open the print dialog: {1}",
  "la ruta no es válida": "the path is not valid",
  "no se pudo copiar el texto al portapapeles: {error}": "could not copy the text to the clipboard: {1}",
  "{} no es una carpeta privada de este usuario": "{1} is not a private folder of this user",
  "no se pudieron borrar las exportaciones: {error}": "could not delete the exports: {1}",
  "no se pudo crear la carpeta de la exportación": "could not create the export folder",
  "la exportación tiene adjuntos repetidos": "the export has repeated attachments",
  "no se pudo exportar {}: {error}": "could not export {1}: {2}",
  "no se pudo exportar {NOTE_FILE}: {error}": "could not export {1}: {2}",
  "imagen del portapapeles inválida: {error}": "invalid clipboard image: {1}",
  "no se pudo copiar la imagen al portapapeles: {error}":
    "could not copy the image to the clipboard: {1}",
  "no se pudo leer la imagen del portapapeles: {error}":
    "could not read the clipboard image: {1}",
  "la imagen del portapapeles no es válida": "the clipboard image is not valid",
  "no se pudo leer el texto del portapapeles: {error}":
    "could not read clipboard text: {1}",
  "no se puede consultar el espacio libre: {error}": "cannot check free disk space: {1}",
  "no se puede consultar la disponibilidad de inodos: {}":
    "cannot check inode availability: {1}",
  "no se puede consultar la memoria libre: {error}": "cannot check free memory: {1}",
  "no hay espacio libre suficiente: se necesitan {} MB y hay {} MB":
    "not enough free disk space: {1} MB needed and {2} MB available",
  "la nota necesita unos {} MB de memoria para abrirse y solo hay {} MB libres":
    "the note needs about {1} MB of memory to open and only {2} MB are free",
  "no hay inodos libres suficientes: se necesitan {} y hay {}":
    "not enough free inodes: {1} needed and {2} available",
  "no se pudo determinar la carpeta de datos de la aplicación":
    "could not determine the application data folder",
  "no se pudo determinar la carpeta de configuración de la aplicación":
    "could not determine the application configuration folder",
  "identificador de nota inválido": "invalid note identifier",
  "no se pudo crear la carpeta {}: {error}": "could not create folder {1}: {2}",
  "no se pudieron fijar los permisos de {}: {error}":
    "could not set permissions for {1}: {2}",
  "la ruta debe ser absoluta": "the path must be absolute",
  "la nota debe tener extensión .carpi": "the note must have the .carpi extension",
  "nombre de adjunto inválido: {name}": "invalid attachment name: {1}",
  "nombre de asset inválido: {name}": "invalid asset name: {1}",
  "no se pudieron leer las preferencias: {error}": "could not read preferences: {1}",
  "el archivo de preferencias no es válido": "the preferences file is not valid",
  "las preferencias superan 1 MB": "the preferences exceed 1 MB",
  "las preferencias no son UTF-8 válido": "the preferences are not valid UTF-8",
  "el archivo no fue elegido en un diálogo de esta sesión":
    "the file was not chosen in a dialog from this session",
  "no es un archivo válido: {}": "not a valid file: {1}",
  "no hay memoria libre suficiente para pegar el portapapeles":
    "not enough free memory to paste the clipboard",
  "estado de la aplicación bloqueado": "application state is locked",
  "no se puede abrir {}: {error}": "cannot open {1}: {2}",
  "la nota cambió mientras se leía": "the note changed while it was being read",
  "la nota no está abierta": "the note is not open",
  "la nota no tiene versión conocida": "the note has no known version",
  "no se puede leer la nota: {error}": "cannot read the note: {1}",
  "falta la ruta de guardado": "missing save path",
  "no hay un guardado preparado": "there is no prepared save",
  "no se puede leer la nota actual: {error}": "cannot read the current note: {1}",
  "no se puede leer la nota guardada: {error}": "cannot read the saved note: {1}",
  "no se pudo limpiar la carpeta de trabajo: {error}":
    "could not clean the working folder: {1}",
  "no se puede leer la carpeta de datos: {error}": "cannot read the data folder: {1}",
  "solo se pueden enviar a la papelera archivos del staging o borradores":
    "only files in the working folder or drafts can be moved to the trash",
  "no se pudo mover a la papelera: {error}": "could not move to the trash: {1}",
  "{name}: el adjunto está vacío": "{1}: the attachment is empty",
  "no existe el adjunto: {name}": "attachment does not exist: {1}",
  "no es un archivo válido: {name}": "not a valid file: {1}",
  "no se puede leer el adjunto {name}: {error}": "cannot read attachment {1}: {2}",
  "no se pudo descartar {name}: {error}": "could not discard {1}: {2}",
  "no se pudo borrar el borrador: {error}": "could not delete the draft: {1}",
  "no se pudo leer el borrador: {error}": "could not read the draft: {1}",
  "no existe el adjunto del borrador: {name}": "draft attachment does not exist: {1}",
  "no se puede leer el adjunto del borrador {name}: {error}":
    "cannot read draft attachment {1}: {2}",
  "el historial no está disponible": "history is not available",
  "no existe el adjunto preparado: {}": "staged attachment does not exist: {1}",
  "no se puede leer el adjunto {}: {error}": "cannot read attachment {1}: {2}",
  "el checkpoint es demasiado grande": "the checkpoint is too large",
  "no se pudo leer la carpeta de adjuntos: {error}":
    "could not read the attachments folder: {1}",
  "no se pudo leer un adjunto preparado: {error}":
    "could not read a staged attachment: {1}",
  "no se pudo conservar el adjunto {name}: {error}":
    "could not keep attachment {1}: {2}",
  "no se pudo apartar la carpeta de adjuntos: {error}":
    "could not set aside the attachments folder: {1}",
  "no se pudo reemplazar la carpeta de adjuntos: {error}":
    "could not replace the attachments folder: {1}",
  "no se pudo crear la carpeta de adjuntos: {error}":
    "could not create the attachments folder: {1}",
  "esta compilación no se actualiza sola (compilación local)":
    "this build does not update itself (local build)",
  "la auto-actualización solo está disponible en Linux; descarga el instalador desde GitHub":
    "self-update is only available on Linux; download the installer from GitHub",
  "no se pudo ubicar el binario de carpinote": "could not locate the carpinote binary",
  "respuesta del release inválida: {e}": "invalid release response: {1}",
  "no se pudo copiar {}: {e}": "could not copy {1}: {2}",
  "no se pudo reemplazar {}: {e}": "could not replace {1}: {2}",
  "no se pudo ubicar la carpeta de instalación":
    "could not locate the installation folder",
  "{} no es escribible: actualiza con install.sh":
    "{1} is not writable: update with install.sh",
  "el release no tiene una compilación linux-x86_64":
    "the release has no linux-x86_64 build",
  "el release no tiene suma de verificación": "the release has no checksum",
  "el release apunta a una URL de descarga no confiable":
    "the release points to an untrusted download URL",
  "suma de verificación": "checksum",
  "no se pudo hacer ejecutable {}: {e}": "could not make {1} executable: {2}",
  "reinicio: {e}": "restart: {1}",
};
