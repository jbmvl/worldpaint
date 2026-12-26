/*
 * farSink — l'effacement au loin des petits objets : ils s'enfoncent dans le
 * sol sur les derniers mètres de leur distance visible (`FAR_VISIBLE_M`).
 *
 * Le seuil se lit au sommet, contre la caméra : rien n'apparaît d'un coup,
 * rien n'oscille à l'arrêt, et le décor n'a pas à se refaire pour que le détail
 * arrive. La couche bâtit ses objets complets (`visibleM` tait le maillage
 * lointain) ou assez loin (`farReach`) pour que la relève les pose enfouis.
 *
 * L'ombre portée ne s'enfonce pas avec l'objet.
 */
import { FAR_VISIBLE_M } from '../core/decorReach.js';

/** Longueur de la descente, en mètres avant la distance visible. */
const FAR_SINK_SPAN_M = 20;

/** Attribut de sommet : profondeur propre à une forme, ajoutée à celle du matériau. */
export const FAR_SINK_ATTRIBUTE = 'aFarSink';

/**
 * Réglage d'un matériau : début et fin de la descente, profondeur atteinte.
 * @param {string} family Clé de `FAR_VISIBLE_M`.
 * @param {number} depthM Assez pour enfouir la pièce la plus haute ; 0 : l'attribut seul décide.
 */
export function createFarSink(family, depthM = 0) {
  const visible = FAR_VISIBLE_M[family];
  return { uFarSink: { value: [visible - FAR_SINK_SPAN_M, visible, depthM] } };
}

/** Branche la descente sur un programme ; `perVertex` : la profondeur vient aussi de l'attribut. */
export function installFarSink(shader, uniforms, { perVertex = false } = {}) {
  shader.uniforms.uFarSink = uniforms.uFarSink;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      uniform vec3 uFarSink;${perVertex ? `\nattribute float ${FAR_SINK_ATTRIBUTE};` : ''}`)
    .replace('#include <project_vertex>', `#include <project_vertex>
      {
        float farDepth = uFarSink.z${perVertex ? ` + ${FAR_SINK_ATTRIBUTE}` : ''};
        if (farDepth > 0.0) {
          mvPosition.xyz -= viewMatrix[1].xyz * farDepth * smoothstep(uFarSink.x, uFarSink.y, length(mvPosition.xyz));
          gl_Position = projectionMatrix * mvPosition;
        }
      }`);
}

/** Fait descendre tout ce que dessine une matière ordinaire à couleurs par sommet ; un seul programme pour toutes. */
export function sinkFarAway(material, family, depthM) {
  const farSink = createFarSink(family, depthM);
  material.onBeforeCompile = (shader) => installFarSink(shader, farSink);
  material.customProgramCacheKey = () => 'far-sink';
}

/** Donne à une forme du mobilier la profondeur qui l'enfouit entière, même agrandie et sur une pente. */
export function setFarSink(THREE, geometry) {
  if (geometry.attributes[FAR_SINK_ATTRIBUTE]) return;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const depthM = geometry.boundingBox.max.y * 1.5 + 0.5;
  const values = new Float32Array(geometry.attributes.position.count).fill(depthM);
  geometry.setAttribute(FAR_SINK_ATTRIBUTE, new THREE.BufferAttribute(values, 1));
}
