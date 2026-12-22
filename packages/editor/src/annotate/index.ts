// Entry of the annotation chunk; only ever loaded with a dynamic import.
export { default as Annotator } from "@/annotate/Annotator.svelte";
export { hidesContent } from "@/annotate/edits.ts";
export { annotatedImage, openAnnotation } from "@/annotate/session.ts";
