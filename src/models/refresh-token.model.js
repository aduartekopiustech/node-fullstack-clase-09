import { DataTypes, Model } from "sequelize";
import { sequelize } from "../config/database.js";

/**
 * Sesión de larga duración de un usuario (issue #8).
 *
 * Se guarda el HASH SHA-256 del token opaco, nunca el valor: si alguien lee la
 * tabla no puede reusar las sesiones. El token en claro solo existe en la
 * respuesta del login/refresh y en el cliente que lo guardó.
 */
export class RefreshToken extends Model {}

RefreshToken.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    userId: {
      // FK a users. ON DELETE CASCADE (ver src/models/index.js): sin usuario
      // no hay sesión que renovar, así que las filas se van con él.
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    tokenHash: {
      // SHA-256 en hexadecimal (64 caracteres). Único: un token identifica
      // una sola sesión y el login lo busca por esta columna.
      type: DataTypes.STRING(64),
      allowNull: false,
      unique: true,
      validate: {
        is: {
          args: /^[0-9a-f]{64}$/,
          msg: "Token hash must be a SHA-256 hexadecimal digest",
        },
      },
    },
    expiresAt: {
      // TIMESTAMPTZ: vence en un instante concreto, igual que scheduled_at.
      type: DataTypes.DATE,
      allowNull: false,
    },
    revokedAt: {
      // null = sesión activa. Se llena al rotar, al hacer logout, al detectar
      // reuso o al desactivar/borrar al usuario.
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    modelName: "RefreshToken",
    tableName: "refresh_tokens",
    underscored: true,
    timestamps: true,
  },
);
