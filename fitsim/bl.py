"""Blender helpers shared by the Blender stages (calibrate, simulate). Import only inside Blender / bpy."""
from __future__ import annotations

import bpy
import numpy as np


def reset_scene(fps: int = 24) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = fps
    sc.gravity = (0.0, 0.0, -9.81)
    sc.use_gravity = True


def mesh_object(name: str, v: np.ndarray, f: np.ndarray | None = None, edges: np.ndarray | None = None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, p)) for p in v],
                   [] if edges is None else [tuple(map(int, e)) for e in edges],
                   [] if f is None else [tuple(map(int, t)) for t in f])
    me.validate(clean_customdata=False)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def vertex_group(ob, name: str, idx, weight: float | np.ndarray = 1.0):
    vg = ob.vertex_groups.get(name) or ob.vertex_groups.new(name=name)
    idx = np.asarray(idx, int)
    if np.isscalar(weight):
        vg.add(idx.tolist(), float(weight), "REPLACE")
    else:
        w = np.round(np.asarray(weight, float), 4)
        for val in np.unique(w):
            vg.add(idx[w == val].tolist(), float(val), "REPLACE")
    return vg


def add_rest_shape(ob, rest: np.ndarray, name: str = "rest"):
    if ob.data.shape_keys is None:
        ob.shape_key_add(name="Basis", from_mix=False)
    sk = ob.shape_key_add(name=name, from_mix=False)
    sk.data.foreach_set("co", np.asarray(rest, np.float32).reshape(-1))
    sk.value = 0.0
    return sk


def coords(ob) -> np.ndarray:
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    ev.to_mesh_clear()
    co = co.reshape(-1, 3).astype(np.float64)
    M = np.array(ob.matrix_world)
    return co @ M[:3, :3].T + M[:3, 3]


def collider(ob, thickness_outer=0.002, thickness_inner=0.01, friction=5.0, damping=0.5):
    ob.modifiers.new("collision", "COLLISION")
    c = ob.collision
    c.thickness_outer, c.thickness_inner = thickness_outer, thickness_inner
    c.cloth_friction, c.damping = friction, damping
    c.use_culling = True
    return c


def cloth(ob, frames: int, *, mass, tension, compression, shear, bending, quality=10, air=1.0,
          pin_group=None, pin_stiffness=1.0, collision=True, distance_min=0.002, self_collision=False,
          self_distance=0.002, sewing=False, sewing_force=0.0, rest_shape=None, collision_quality=4,
          tension_damping=5.0, compression_damping=5.0, shear_damping=5.0, bending_damping=0.5):
    mod = ob.modifiers.new("cloth", "CLOTH")
    s, c = mod.settings, mod.collision_settings
    s.quality, s.mass, s.air_damping = quality, mass, air
    s.tension_stiffness, s.compression_stiffness, s.shear_stiffness, s.bending_stiffness = \
        tension, compression, shear, bending
    s.tension_damping, s.compression_damping = tension_damping, compression_damping
    s.shear_damping, s.bending_damping = shear_damping, bending_damping
    s.bending_model = "ANGULAR"
    if pin_group:
        s.vertex_group_mass, s.pin_stiffness = pin_group, pin_stiffness
    if sewing:
        s.use_sewing_springs, s.sewing_force_max = True, sewing_force
    if rest_shape is not None:
        s.rest_shape_key = rest_shape
    c.use_collision, c.distance_min, c.collision_quality = collision, distance_min, collision_quality
    c.use_self_collision, c.self_distance_min = self_collision, self_distance
    mod.point_cache.frame_start, mod.point_cache.frame_end = 1, frames
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 1, frames
    return mod


def run(ob, frames: int, every: int = 0, callback=None):
    sc = bpy.context.scene
    for fr in range(1, frames + 1):
        sc.frame_set(fr)
        if callback and every and fr % every == 0:
            callback(fr, coords(ob))
    return coords(ob)
