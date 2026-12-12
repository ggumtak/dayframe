"""Blender 4.3: build the Dayframe owl, rig and render a single transparent 24-frame cheer.
blender -b -t 4 --python scripts/art/ailey.py -- /tmp/ailey
ffmpeg -framerate 24 -i /tmp/ailey/%02d.png -vf "tile=6x4" -frames:v 1 assets/images/ailey-cheer.png
"""
import math
import sys
from pathlib import Path
import bpy
from mathutils import Vector

out = Path(sys.argv[sys.argv.index('--') + 1])
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 42
scene.cycles.max_bounces = 4
scene.cycles.use_denoising = False
scene.render.film_transparent = True
scene.render.image_settings.color_mode = 'RGBA'
scene.render.resolution_x = scene.render.resolution_y = 180
scene.render.resolution_percentage = 100
scene.render.fps = 24
scene.frame_end = 24
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.view_settings.exposure = -0.54
scene.world = bpy.data.worlds.new('Skylight')
scene.world.color = (0.55, 0.62, 0.79)
deg = math.radians

def clay(name, color, rough=.4, metal=0, emission=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    node = mat.node_tree.nodes.get('Principled BSDF')
    rgba = tuple((n/255)**2.2 for n in bytes.fromhex(color)) + (1,)
    mat.diffuse_color = rgba
    for key, value in [('Base Color', rgba), ('Metallic', metal), ('Roughness', rough),
                       ('Emission Color', rgba), ('Emission Strength', emission)]:
        node.inputs[key].default_value = value
    return mat

orange = clay('Apricot', 'F8730E')
cream = clay('Soft vanilla', 'FFF3CD')
rust = clay('Tangerine', 'D84A0C')
gold = clay('Marigold', 'FFA719', .35)
rose = clay('Peach', 'FF7661')
rim = clay('Espresso', '381E26', .28, .22)
ink = clay('Glass', '301820', .16)
shine = clay('Porcelain', 'FFFFFF', .3, emission=.5)
blue = clay('Cobalt', '214AF9', .28, .06)
sun = clay('Spark', 'FFBE23', .28, .15, .65)
aqua = clay('Aqua', '54DBFF', .3, emission=.35)

def place(obj, parent, name, pos):
    obj.name, obj.parent, obj.location = name, parent, pos
    return obj

def joint(name, parent=None, pos=(0,0,0)):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    return place(obj, parent, name, pos)

def oval(parent, title, mat, pos, scale, tilt=0):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=24)
    obj = place(bpy.context.object, parent, title, pos)
    obj.scale = scale
    obj.rotation_euler.y = deg(tilt)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def stroke(parent, name, mat, points, width, closed=False):
    data = bpy.data.curves.new(name, 'CURVE')
    data.dimensions, data.bevel_depth, data.bevel_resolution = '3D', width, 4
    data.use_fill_caps = True
    sp = data.splines.new('POLY')
    sp.points.add(len(points)-1)
    sp.use_cyclic_u = closed
    for p, co in zip(sp.points, points):
        p.co = (*co, 1)
    data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return place(obj, parent, name, (0,0,0))

base = joint('Hop')
bird = joint('Twist', base, (0,0,1.08))
oval(bird, 'Body', orange, (0,0,-.03), (.91,.74,1.01))
oval(bird, 'Head', orange, (0,-.013,.32), (.94,.765,.79))
oval(bird, 'Chest', gold, (0,-.496,-.35), (.61,.274,.53))
wings, eyes, smiles = [], [], []
for side in (-1,1):
    s = side
    oval(bird, 'Foot', gold, (s*.35,-.2,-.95), (.225,.26,.115))
    oval(bird, 'Tuft', orange, (s*.137,.02,1.024), (.101,.14,.228), s*50)
    oval(bird, 'Mask', cream, (s*.325,-.638,.342), (.476,.164,.486), -s*19)
    oval(bird, 'Cheek', rose, (s*.56,-.768,.112), (.107,.029,.058))
    eye = joint('Blink', bird, (s*.358,-.808,.383))
    eyes.append(eye)
    oval(eye, 'Pupil', ink, (0,0,0), (.164,.079,.20))
    oval(eye, 'Catchlight', shine, (-.046,-.073,.079), (.052,.017,.054))
    oval(eye, 'Pinlight', shine, (.059,-.078,-.05), (.023,.012,.025))
    smile = joint('Glee', bird, (s*.358,-.852,.35))
    smiles.append(smile)
    stroke(smile,'Happy eyes',ink,[(i*.014,0,.09*(1-(i/10)**2)) for i in range(-10,11)],.035)
    pts = [(s*.358 + .326*math.cos(i*math.pi/32),-.83,.36+.314*math.sin(i*math.pi/32)) for i in range(64)]
    stroke(bird,'Round spectacles',rim,pts,.035,True)
    stroke(bird,'Temple',rim,[(s*.678,-.82,.39),(s*.889,-.27,.38)],.032)
    wing = joint('Shoulder', bird, (s*.75,-.05,.01))
    wings.append(wing)
    oval(wing,'Wing',rust,(s*.14,0,-.32),(.2,.31,.46),-s*16)
    oval(wing,'Wing cover',orange,(s*.14,-.15,-.26),(.184,.228,.386),-s*12)
    for i in range(2):
        oval(wing,'Feather',orange,(s*(.19-.105*i),-.09-.11*i,-.55),(.114,.131,.236-.045*i),-s*18)
stroke(bird,'Bridge',rim,[(-.066,-.84,.368),(0,-.84,.384),(.066,-.84,.368)],.032)
oval(bird,'Beak',gold,(0,-.838,.193),(.11,.115,.109))
oval(bird,'Beak tip',rust,(0,-.815,.127),(.075,.081,.093))
badge = joint('Medallion', bird, (0,-.78,-.459))
oval(badge,'Brim',cream,(0,0,0),(.385,.095,.385))
oval(badge,'Enamel',blue,(0,-.044,0),(.348,.106,.348))
mark = [(-.179,-.153,.001),(-.046,-.162,-.124),(.19,-.153,.134)]
stroke(badge,'Check',shine,mark,.056)
for pos in mark:
    oval(badge,'Round cap',shine,pos,(.056,)*3)

def glint(parent, mat, r):
    pts = [(r*math.cos(i*math.pi/16)**3,0,r*1.15*math.sin(i*math.pi/16)**3) for i in range(32)]
    pts += [(0,.055,0),(0,-.055,0)]
    mesh = bpy.data.meshes.new('Sparkle')
    mesh.from_pydata(pts,[],[(32,(i+1)%32,i) for i in range(32)]+[(33,i,(i+1)%32) for i in range(32)])
    obj = bpy.data.objects.new('Sparkle',mesh)
    scene.collection.objects.link(obj)
    mesh.materials.append(mat)
    return place(obj,parent,'Sparkle',(0,0,0))

def pose(obj, frame, scale=None, rot=None, pos=None):
    for path,value in [('scale',scale),('rotation_euler',rot),('location',pos)]:
        if value is not None:
            setattr(obj,path,value)
            obj.keyframe_insert(data_path=path,frame=frame)

# Wind-up, ballistic rise, landing and a small recovery bounce.
for f in range(1,25):
    t = max(0,min(1,(f-4)/12))
    h = 4*.58*t*(1-t)
    if f >= 17:
        h = .082*max(0,1-((f-19)/2)**2)
    pose(base,f,pos=(0,0,h))
for f,stretch,tilt,yaw,swing in [(1,1,-3,7,6),(4,.83,4,0,0),(6,1.09,1,-6,45),(9,1,-9,-11,112),
                                    (12,1,-8,1,105),(15,1.055,1,8,51),(17,.86,6,7,30),
                                    (20,1.03,1,-5,41),(24,1,-3,-5,6)]:
    pose(base,f,scale=(stretch**-.5,stretch**-.5,stretch))
    pose(bird,f,rot=(0,deg(tilt),deg(yaw)))
    for s,wing in zip((-1,1),wings):
        pose(wing,f,rot=(0,deg(-s*swing),0))
for f,blink in [(1,1),(3,.97),(4,.09),(5,1),(7,1),(8,.001),(13,.001),(14,1),(24,1)]:
    for eye,smile in zip(eyes,smiles):
        pose(eye,f,scale=(1,1,blink))
        pose(smile,f,scale=((1 if blink < .01 else .001),)*3)
for f,amount in [(1,.75),(5,.65),(9,1.12),(12,1),(17,.88),(21,1),(24,1)]:
    pose(badge,f,scale=(amount,)*3)
for i,(x,z,r) in enumerate([(-1.21,2.34,.244),(.99,2.5,.217),(1.34,1.16,.182),(-1.25,.92,.139),
                              (-.64,2.68,.114),(1.43,2.12,.115),(.99,.58,.1),(-1.41,1.45,.095)]):
    star=joint('Glint')
    if i < 5:
        glint(star, sun if i<3 else aqua,r)
    else:
        oval(star,'Confetti',aqua if i%2 else sun,(0,0,0),(r*.6,r*.52,r*.87))
    delay=i%4
    for f,k,amount in [(5,.58,.001),(9,1,1),(12,1.08,.78),(17,1.17,.001)]:
        pose(star,f+delay,scale=(amount,)*3,rot=(0,deg((f-9)*7+x*14),0),pos=(x*k,-.63,1.51+(z-1.51)*k))
def aim(obj, pos):
    obj.rotation_euler=(Vector(pos)-obj.location).to_track_quat('-Z','Y').to_euler()
for name,pos,power,size,tint in [
    ('Key',(-3.6,-4.4,6),585,4.1,(1,.89,.75)),('Softbox',(4,-3.4,3.2),300,4,(.79,.88,1)),
    ('Edge',(1,1.9,4.5),620,3,(1,.69,.36))]:
    bpy.ops.object.light_add(type='AREA',location=pos)
    light=bpy.context.object
    light.name=name
    light.data.energy,light.data.size,light.data.color=power,size,tint
    aim(light,(0,0,1.2))
bpy.ops.object.camera_add(location=(0,-9,2.42))
cam=scene.camera=bpy.context.object
cam.data.type='ORTHO'
cam.data.ortho_scale=3.46
aim(cam,(0,0,1.47))
scene.render.filepath=str(out/'##')
scene.frame_set(10)
bpy.ops.wm.save_as_mainfile(filepath=str(out/'Ailey.blend'))
for f in [10,24]+[n for n in range(1,25) if n not in (10,24)]:
    scene.frame_set(f)
    scene.render.filepath=str(out/f'{f:02}.png')
    bpy.ops.render.render(write_still=True)
