// Entry of the annotation chunk; only ever loaded with a dynamic import.
export { default as Annotator } from "@/annotate/Annotator.svelte";
export { hidesContent } from "@/annotate/edits.js";
export { annotatedImage, openAnnotation } from "@/annotate/session.js";
