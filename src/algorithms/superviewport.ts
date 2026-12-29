/**
 * Copyright 2021 Google LLC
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

import {
  AbstractViewportAlgorithm,
  AlgorithmInput,
  AlgorithmOutput,
  ViewportAlgorithmOptions,
} from "./core";
import { SuperClusterOptions } from "./supercluster";
import SuperCluster, { ClusterFeature } from "supercluster";
import { MarkerUtils, Marker } from "../marker-utils";
import { Cluster } from "../cluster";
import { areClustersEqual, areMarkersEqual, getPaddedViewport } from "./utils";
import { assertNotNull } from "../utils";

export interface SuperClusterViewportOptions
  extends SuperClusterOptions, ViewportAlgorithmOptions {}

export interface SuperClusterViewportState {
  /* The current zoom level */
  zoom: number;

  /* The current viewport as a bbox [westLng, southLat, eastLng, northLat] */
  view: [number, number, number, number];
}

/**
 * A very fast JavaScript algorithm for geospatial point clustering using KD trees.
 *
 * @see https://www.npmjs.com/package/supercluster for more information on options.
 */
export class SuperClusterViewportAlgorithm extends AbstractViewportAlgorithm {
  protected superCluster: SuperCluster;
  protected markers?: Marker[];
  protected clusters?: Cluster[];
  protected state: SuperClusterViewportState;
  protected reloadPending = false;
  private readonly includeExpansionZoom: boolean;

  constructor({
    maxZoom,
    radius = 60,
    viewportPadding = 60,
    includeExpansionZoom = false,
    ...options
  }: SuperClusterViewportOptions) {
    super({ maxZoom, viewportPadding });

    this.includeExpansionZoom = includeExpansionZoom;
    this.superCluster = new SuperCluster({
      maxZoom: this.maxZoom,
      radius,
      ...options,
    });

    this.state = { zoom: -1, view: [0, 0, 0, 0] };
  }

  public calculate(input: AlgorithmInput): AlgorithmOutput {
    const state = this.getViewportState(input);

    let markersChanged = false;

    // recompute clusters when the marker inputs have changed
    const reloading = this.reloadPending;
    if (reloading || !areMarkersEqual(input.markers, this.markers)) {
      this.reloadPending = false;
      markersChanged = true;
      this.markers = [...input.markers];

      const points = this.markers.map((marker) => {
        const position = MarkerUtils.getPosition(marker);
        const coordinates = [position.lng(), position.lat()];

        return {
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates,
          },
          properties: { marker },
        };
      });

      this.superCluster.load(points);
    }

    // when input is empty, return right away
    if (input.markers.length === 0) {
      this.clusters = [];

      return { clusters: this.clusters, changed: markersChanged };
    }

    const newClusters = this.cluster(input);
    const clustersChanged =
      reloading || !areClustersEqual(this.clusters, newClusters);

    this.state = state;
    this.clusters = newClusters;

    return { clusters: this.clusters, changed: clustersChanged };
  }

  /**
   * Makes the next call to {@link calculate} reload the index and report the
   * clusters as changed. Call it after moving a marker in place, which the
   * cache cannot detect.
   */
  public reset(): void {
    this.reloadPending = true;
  }

  public cluster(input: AlgorithmInput): Cluster[] {
    /* recalculate new state because we can't use the cached version. */
    const state = this.getViewportState(input);

    return this.superCluster
      .getClusters(state.view, state.zoom)
      .map((feature) =>
        this.transformCluster(feature as ClusterFeature<{ marker: Marker }>)
      );
  }

  protected transformCluster({
    geometry: {
      coordinates: [lng, lat],
    },
    properties,
  }: ClusterFeature<{ marker: Marker }>): Cluster {
    if (properties.cluster) {
      return new Cluster({
        markers: this.superCluster
          .getLeaves(properties.cluster_id, Infinity)
          .map((leaf) => leaf.properties.marker),
        position: { lat, lng },
        expansionZoom: this.includeExpansionZoom
          ? this.superCluster.getClusterExpansionZoom(properties.cluster_id)
          : undefined,
      });
    }

    const marker = properties.marker;

    return new Cluster({
      markers: [marker],
      position: MarkerUtils.getPosition(marker),
    });
  }

  protected getViewportState(input: AlgorithmInput): SuperClusterViewportState {
    const mapZoom = input.map.getZoom();
    const mapBounds = input.map.getBounds();

    assertNotNull(mapZoom);
    assertNotNull(mapBounds);

    return {
      zoom: Math.round(mapZoom),
      view: getPaddedViewport(
        mapBounds,
        input.mapCanvasProjection,
        this.viewportPadding
      ),
    };
  }
}
