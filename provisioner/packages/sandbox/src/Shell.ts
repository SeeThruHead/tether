import { String } from "effect"

export const quote = (text: string): string => `'${String.replaceAll("'", "'\\''")(text)}'`
