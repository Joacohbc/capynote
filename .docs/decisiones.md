# Registro de decisiones

Constancia de cada decisión tomada mientras se ejecuta el roadmap: qué se preguntó, qué se eligió, quién lo decidió y por qué. Las decisiones estructurales también quedan como fila `Dn` en [architecture.md](architecture.md#5-decisiones); aquí queda el detalle y el contexto.

| Fecha | Punto | Pregunta | Opciones | Elegida | Decidió | Por qué |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-20 | C0 | ¿Se mantiene la compatibilidad con el formato externo anterior? | Mantener / quitar | Quitar | Usuario | Quedó obsoleta; capynote pasa a ser el editor propio. |
| 2026-12-20 | C1 | ¿Los límites de las notas se hacen cumplir? | Solo quitar los topes nuevos / ningún límite obligatorio / avisar en vez de bloquear | Ningún límite obligatorio | Usuario | Un límite solo bloquea si pone en riesgo el dispositivo; lo demás avisa antes de continuar y deja seguir. |
| 2026-12-20 | C1 | ¿Qué bloquea entonces? | — | Rutas inseguras, archivos repetidos, falta de espacio libre (margen de 512 MiB o 5 % del disco), cabeceras zip que mienten sobre el tamaño, guardar encima de una versión más nueva | Usuario + Opus | Son los casos que dañan la máquina o borran datos de otra versión. |
| 2026-12-20 | C1 | ¿Cuándo se avisa antes de descomprimir? | — | Siempre que se supere un umbral, sin opción de «no volver a preguntar» | Usuario | El aviso es la única defensa ante un archivo enorme; no debe poder silenciarse. |
| 2026-12-20 | C1 | ¿Se quitan también los límites de contenido (bloques, tablas, texto)? | Quitar / mantener | Quitar | Usuario | Hoy recortan contenido al abrir y se pierde. |
| 2026-12-20 | Orquestación | ¿Cuántas rondas de corrección por punto? | 3 y preguntar / hasta cerrar | Hasta cerrar todos los hallazgos | Usuario | Prefiere terminar bien antes que cortar en un número fijo. |
| 2026-12-20 | Orquestación | ¿Cuándo interviene Opus en el código? | — | Solo si DeepSeek muestra una imposibilidad clara | Usuario | Opus planifica, orquesta, audita y revisa; DeepSeek implementa. |
| 2026-12-20 | S7, S8 | ¿Se crea el repo en GitHub? | Público / privado / nada por ahora | Nada por ahora | Usuario | Se decide más adelante. Consecuencia: S7 queda como workflows sin ejecutar y S8 usa una dependencia por ruta local en una rama local de capy. |
| 2026-12-20 | Entrega | ¿Commits, push y PR? | Commit local, push y PR al final / por punto / solo local | Commit local por punto; push y PR al final, con una aprobación | Usuario | Revisa todo junto antes de publicar. Nunca se hace merge. |
| 2026-12-20 | S6 | ¿Cómo se valida macOS y Windows? | CI de GitHub / solo Linux | CI de GitHub | Usuario | Sin repo en GitHub todavía, en local se valida Linux y `cargo check --target` donde se pueda; la validación real queda para cuando exista el CI. |
| 2026-12-20 | Roadmap | ¿Quién decide las decisiones abiertas (S2, S5)? | Opus decide y reporta / preguntar | Preguntar cada una y dejar constancia aquí | Usuario | Quiere decidir con los datos del spike a la vista. |
| 2026-12-20 | S0 | ¿Worktrees para trabajar puntos en paralelo? | Worktrees / ramas del checkout principal | Ramas del checkout principal, en secuencia; en paralelo solo si tocan archivos distintos | Opus | El devcontainer monta solo el checkout principal; un worktree no se puede compilar ni probar dentro. |
