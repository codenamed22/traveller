import { readFileSync } from "node:fs";
import { geoContains } from "d3-geo";
import { feature } from "topojson-client";
import type { FeatureCollection, Geometry } from "geojson";
import type { GeometryCollection, Topology } from "topojson-specification";
import { describe, expect, it } from "vitest";

// The reel's globe draws India with its borders as Indian law prescribes; a rebuild of the outlines must keep that.
describe("the reel's world outlines", () => {
  for (const level of ["coarse", "fine"]) {
    it(`draws India's borders as India does (${level})`, () => {
      const topology = JSON.parse(readFileSync(`public/reel-world-${level}.json`, "utf8")) as Topology<{ countries: GeometryCollection; land: GeometryCollection }>;
      expect(Object.keys(topology.objects).sort()).toEqual(["countries", "land"]);
      const countries = (feature(topology, topology.objects.countries) as FeatureCollection<Geometry, { NAME: string }>).features;
      const owner = (lng: number, lat: number) => countries.filter((country) => geoContains(country, [lng, lat])).map((country) => country.properties.NAME);
      for (const [lng, lat] of [[73.47, 34.37], [74.31, 35.92], [75.63, 35.3], [79.5, 35.0], [77.58, 34.16], [74.8, 34.08], [91.86, 27.59], [93.62, 27.08]]) {
        expect(owner(lng, lat)).toEqual(["India"]);
      }
      expect(owner(74.35, 31.55)).toEqual(["Pakistan"]);
      expect(owner(89.64, 27.47)).toEqual(["Bhutan"]);
    });
  }
});
