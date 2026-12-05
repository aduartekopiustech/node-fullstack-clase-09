import * as yup from "yup";

// Contrato de POST /api/auth/refresh y POST /api/auth/logout: el refresh token
// viaja en el body del JSON (decisión del issue #8, no en cookie), así que es
// el único campo aceptado.
//
// `strict()` evita que Yup convierta números u objetos ("42", "[object Object]")
// en un string válido: un token solo puede ser el string Base64URL que emite
// el login. Sin strict, un body con un objeto además rompía `trim()` con un
// TypeError (500) en vez de un 400.
export const refreshTokenDto = yup
  .object({
    refreshToken: yup.string().strict().trim().required(),
  })
  .noUnknown(true, "Unknown fields are not allowed");
