/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import SuperCluster from "supercluster";
import { MapCanvasProjection } from "@googlemaps/jest-mocks";
import { createMarker, initializeMocks } from "../test-helpers";
import { SuperClusterAlgorithm, SuperClusterOptions } from "./supercluster";
import { SuperClusterViewportAlgorithm } from "./superviewport";

initializeMocks();

describe.each([SuperClusterAlgorithm, SuperClusterViewportAlgorithm])(
  "expansion zoom with %p",
  (Algorithm) => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    function setup(options: SuperClusterOptions) {
      const algorithm = new Algorithm(options);
      const map = new google.maps.Map(document.createElement("div"));
      const mapCanvasProjection = new MapCanvasProjection();
      if (algorithm instanceof SuperClusterViewportAlgorithm) {
        // The LatLngBounds mock has no extent, so view the whole world.
        algorithm["getViewportState"] = () => ({
          zoom: map.getZoom()!,
          view: [-180, -90, 180, 90],
        });
      }

      function calculate(zoom: number, longitudes: number[]) {
        map.getZoom = jest.fn().mockReturnValue(zoom);
        const markers = longitudes.map((lng) =>
          createMarker(google.maps.marker.AdvancedMarkerElement, {
            lat: 0,
            lng,
          })
        );
        return algorithm.calculate({ map, mapCanvasProjection, markers });
      }
      return calculate;
    }

    test("skips the lookup by default", () => {
      const calculate = setup({});
      const lookup = jest.spyOn(
        SuperCluster.prototype,
        "getClusterExpansionZoom"
      );
      const { clusters } = calculate(0, [0, 1]);
      expect(clusters[0].expansionZoom).toBeUndefined();
      expect(lookup).not.toHaveBeenCalled();
    });

    test("reports the first split even when a child is still a cluster", () => {
      const calculate = setup({ includeExpansionZoom: true });
      const points = [-0.01, 0, 3];
      const { clusters } = calculate(0, points);
      const zoom = clusters[0].expansionZoom!;
      expect(zoom).toBeGreaterThan(1);
      expect(calculate(zoom - 1, points).clusters).toHaveLength(1);

      const children = calculate(zoom, points).clusters;
      expect(children).toHaveLength(2);
      const group = children.find((c) => c.markers.length === 2);
      const single = children.find((c) => c.markers.length === 1);
      expect(group!.expansionZoom).toBeGreaterThan(zoom);
      expect(single!.expansionZoom).toBeUndefined();
    });

    test("returns maxZoom + 1 for coincident points", () => {
      const calculate = setup({ includeExpansionZoom: true, maxZoom: 8 });
      const points = [0, 0];
      const { clusters } = calculate(8, points);
      expect(clusters[0].expansionZoom).toBe(9);
      expect(calculate(9, points).clusters).toHaveLength(2);
    });

    test("reports a changed zoom even when the center and count stay the same", () => {
      const calculate = setup({ includeExpansionZoom: true });
      const before = calculate(0, [-11.25, 11.25]).clusters[0];
      const after = calculate(0, [-2.8125, 2.8125]);
      expect(before.position.equals(after.clusters[0].position)).toBe(true);
      expect(after.clusters[0].expansionZoom).toBeGreaterThan(
        before.expansionZoom!
      );
      expect(after.changed).toBe(true);
    });
  }
);
