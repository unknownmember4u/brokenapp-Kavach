import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { API_BASE_PATH } from "@kavach/contracts";
import type { ApiErrorEnvelope } from "@kavach/shared-types";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  buildMapStyle,
  buildTileJson,
  loadRegionsManifest,
  parseHttpRangeHeader,
  resolveSafeTileFile
} from "../tiles/tile-server.js";
import { requireActor } from "./auth-guard.js";

const themeParamsSchema = z.object({
  theme: z.enum(["day", "lowlight"])
});

const tileCoordParamsSchema = z.object({
  z: z.coerce.number().int().min(0).max(16),
  x: z.coerce.number().int().min(0),
  y: z.coerce.number().int().min(0)
});

const fontParamsSchema = z.object({
  fontstack: z.string().regex(/^[A-Za-z0-9 ,._-]+$/),
  range: z.string().regex(/^\d+-\d+$/)
});

const spriteParamsSchema = z.object({
  asset: z.enum(["sprite.json", "sprite.png", "sprite@2x.json", "sprite@2x.png"])
});

export interface TileRouteOptions {
  tilesDir?: string;
  regionsFile?: string;
  rateLimitMax?: number;
}

function notFoundEnvelope(requestId: string, message: string): ApiErrorEnvelope {
  return {
    error: {
      code: "NOT_FOUND",
      message,
      requestId
    }
  };
}

export function registerTileRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  options: TileRouteOptions = {}
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const tilesDir = path.resolve(options.tilesDir ?? path.resolve(process.cwd(), "data/tiles"));
  const regionsFile =
    options.regionsFile ?? path.resolve(process.cwd(), "deploy/tiles/regions.json");
  const tileRateLimit = {
    rateLimit: { max: options.rateLimitMax ?? 600, timeWindow: "1 minute" }
  };

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/tiles/regions`,
    preHandler: [authenticate],
    config: tileRateLimit,
    handler: async (request, reply) => {
      requireActor(request);
      const manifest = loadRegionsManifest(regionsFile);
      reply.header("Cache-Control", "private, max-age=300");
      return manifest;
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/tiles/styles/:theme.json`,
    preHandler: [authenticate],
    config: tileRateLimit,
    schema: { params: themeParamsSchema },
    handler: async (request, reply) => {
      requireActor(request);
      const style = buildMapStyle(request.params.theme, "");
      reply.header("Cache-Control", "private, max-age=3600");
      reply.header("Content-Type", "application/json; charset=utf-8");
      return style;
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/tiles/tilejson.json`,
    preHandler: [authenticate],
    config: tileRateLimit,
    handler: async (request, reply) => {
      requireActor(request);
      const manifest = loadRegionsManifest(regionsFile);
      const region =
        manifest.regions.find((r) => r.id === manifest.defaultRegionId) ?? manifest.regions[0];
      if (!region) {
        return reply.status(404).send(notFoundEnvelope(request.id, "No configured tile region"));
      }
      reply.header("Cache-Control", "private, max-age=3600");
      return buildTileJson("", region);
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/tiles/v1/:z/:x/:y.pbf`,
    preHandler: [authenticate],
    config: tileRateLimit,
    schema: { params: tileCoordParamsSchema },
    handler: async (request, reply) => {
      requireActor(request);
      const { z: zoom, x, y } = request.params;
      const maxCoord = (1 << zoom) - 1;
      if (x > maxCoord || y > maxCoord) {
        return reply
          .status(404)
          .send(notFoundEnvelope(request.id, "Tile coordinate out of bounds"));
      }

      const filePath = resolveSafeTileFile(tilesDir, "v1", String(zoom), String(x), `${y}.pbf`);
      if (!filePath) {
        return reply.status(404).send(notFoundEnvelope(request.id, "Vector tile not found"));
      }

      const stat = statSync(filePath);
      const etag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
      if (request.headers["if-none-match"] === etag) {
        return reply.status(304).send();
      }

      reply.header("ETag", etag);
      reply.header("Cache-Control", "private, max-age=86400");
      reply.header("Content-Type", "application/x-protobuf");
      return reply.send(createReadStream(filePath));
    }
  });

  // PMTiles archive endpoint with HTTP Range (206 Partial Content) support
  app.route({
    method: ["GET", "HEAD"],
    url: `${API_BASE_PATH}/tiles/archive.pmtiles`,
    preHandler: [authenticate],
    config: tileRateLimit,
    handler: async (request, reply) => {
      requireActor(request);
      const filePath = resolveSafeTileFile(tilesDir, "kavach-region.pmtiles");
      if (!filePath) {
        return reply.status(404).send(notFoundEnvelope(request.id, "PMTiles archive not found"));
      }

      const stat = statSync(filePath);
      const totalBytes = stat.size;
      const etag = `W/"${totalBytes}-${Math.trunc(stat.mtimeMs)}"`;

      reply.header("Accept-Ranges", "bytes");
      reply.header("ETag", etag);
      reply.header("Cache-Control", "private, max-age=3600");

      const rangeHeader = request.headers.range;
      if (typeof rangeHeader === "string" && rangeHeader.length > 0) {
        const parsed = parseHttpRangeHeader(rangeHeader, totalBytes);
        if (parsed === "invalid") {
          reply.header("Content-Range", `bytes */${totalBytes}`);
          reply.header("Content-Type", "application/json; charset=utf-8");
          return reply.status(416).send({
            error: {
              code: "VALIDATION_ERROR",
              message: "Requested byte range is not satisfiable",
              requestId: request.id
            }
          } satisfies ApiErrorEnvelope);
        }

        const chunkLen = parsed.end - parsed.start + 1;
        reply.status(206);
        reply.header("Content-Type", "application/vnd.pmtiles");
        reply.header("Content-Range", `bytes ${parsed.start}-${parsed.end}/${totalBytes}`);
        reply.header("Content-Length", String(chunkLen));

        if (request.method === "HEAD") {
          return reply.send();
        }
        return reply.send(createReadStream(filePath, { start: parsed.start, end: parsed.end }));
      }

      reply.header("Content-Type", "application/vnd.pmtiles");
      reply.header("Content-Length", String(totalBytes));
      if (request.method === "HEAD") {
        return reply.send();
      }
      return reply.send(createReadStream(filePath));
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/tiles/fonts/:fontstack/:range.pbf`,
    preHandler: [authenticate],
    config: tileRateLimit,
    schema: { params: fontParamsSchema },
    handler: async (request, reply) => {
      requireActor(request);
      const filePath = resolveSafeTileFile(
        tilesDir,
        "fonts",
        request.params.fontstack,
        `${request.params.range}.pbf`
      );
      if (!filePath) {
        return reply.status(404).send(notFoundEnvelope(request.id, "Glyph range not found"));
      }
      reply.header("Cache-Control", "private, max-age=604800");
      reply.header("Content-Type", "application/x-protobuf");
      return reply.send(createReadStream(filePath));
    }
  });

  typed.route({
    method: "GET",
    url: `${API_BASE_PATH}/tiles/sprites/:asset`,
    preHandler: [authenticate],
    config: tileRateLimit,
    schema: { params: spriteParamsSchema },
    handler: async (request, reply) => {
      requireActor(request);
      const filePath = resolveSafeTileFile(tilesDir, "sprites", request.params.asset);
      if (!filePath) {
        return reply.status(404).send(notFoundEnvelope(request.id, "Sprite asset not found"));
      }
      const isJson = request.params.asset.endsWith(".json");
      reply.header("Cache-Control", "private, max-age=604800");
      reply.header("Content-Type", isJson ? "application/json; charset=utf-8" : "image/png");
      return reply.send(createReadStream(filePath));
    }
  });
}
