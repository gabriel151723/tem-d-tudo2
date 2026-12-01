import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMechanicalAssembly } from './mechanicalAssembly';
import {
  SubsystemId,
  computeAdaptivePixelRatio,
  computeRealisticFps,
  computeResponsiveViewportFraming,
  computeScrollCameraKeyframe,
} from '../utils/catalogLogic';

describe('MISSÃO 03/06 — Reengenharia do Motor 3D e Compatibilidade Mobile', () => {
  it('1. Elimina deriva cumulativa de posição em 10.000 quadros em múltiplas taxas de FPS (15, 30, 60, 144 FPS)', () => {
    const assembly = createMechanicalAssembly(4);
    const baseEngineY = assembly.homePositions.engine.y; // 1.0
    const spreadEngineY = 1.18;
    const explosion = 0.35;
    const expectedCenterY = baseEngineY + spreadEngineY * explosion;

    for (const fps of [15, 30, 60, 144]) {
      const dt = 1 / fps;
      let elapsed = 0;

      for (let frame = 0; frame < 2500; frame++) {
        elapsed += dt;
        assembly.updateKinematics({
          elapsed,
          explosion,
          focusedSubsystem: 'all',
          reducedMotion: false,
        });

        const currentY = assembly.parts.engine.position.y;
        const deviation = Math.abs(currentY - expectedCenterY);
        assert.ok(
          deviation <= 0.030001,
          `Deriva detectada no frame ${frame} (${fps} FPS): y=${currentY}, esperado=${expectedCenterY} ± 0.03`
        );
      }
    }

    assembly.dispose();
  });

  it('2. Garante independência total de taxa de quadros (estado em t depende apenas de elapsed e explosion)', () => {
    const assemblyStepped = createMechanicalAssembly(4);
    const assemblyDirect = createMechanicalAssembly(4);

    const targetTime = 37.42;
    const targetExplosion = 0.68;

    // Simula centenas de quadros com dt variável na instância 1
    let t = 0;
    while (t < targetTime) {
      t = Math.min(targetTime, t + 0.019);
      assemblyStepped.updateKinematics({
        elapsed: t,
        explosion: targetExplosion,
        focusedSubsystem: 'all',
        reducedMotion: false,
      });
    }

    // Calcula diretamente o instante targetTime na instância 2
    assemblyDirect.updateKinematics({
      elapsed: targetTime,
      explosion: targetExplosion,
      focusedSubsystem: 'all',
      reducedMotion: false,
    });

    const subsystems: Array<Exclude<SubsystemId, 'all'>> = [
      'brake',
      'engine',
      'spring',
      'transmission',
    ];

    for (const sub of subsystems) {
      assert.ok(
        Math.abs(assemblyStepped.parts[sub].position.x - assemblyDirect.parts[sub].position.x) < 1e-9
      );
      assert.ok(
        Math.abs(assemblyStepped.parts[sub].position.y - assemblyDirect.parts[sub].position.y) < 1e-9
      );
      assert.ok(
        Math.abs(assemblyStepped.parts[sub].position.z - assemblyDirect.parts[sub].position.z) < 1e-9
      );
      assert.ok(
        Math.abs(assemblyStepped.parts[sub].rotation.z - assemblyDirect.parts[sub].rotation.z) < 1e-9
      );
    }

    assemblyStepped.dispose();
    assemblyDirect.dispose();
  });

  it('3. Respeita prefers-reduced-motion pausando oscilações contínuas e preservando explosão e foco', () => {
    const assembly = createMechanicalAssembly(4);

    assembly.updateKinematics({
      elapsed: 125.6,
      explosion: 0.5,
      focusedSubsystem: 'engine',
      reducedMotion: true,
    });

    // Em reducedMotion, rotações permanecem exatamente nas homeRotations
    assert.strictEqual(assembly.parts.brake.rotation.z, assembly.homeRotations.brake.z);
    assert.strictEqual(
      assembly.parts.transmission.rotation.z,
      assembly.homeRotations.transmission.z
    );
    assert.strictEqual(assembly.energyRings.rotation.z, 0);
    assert.strictEqual(assembly.energyRings.rotation.x, 0);

    // Mas a separação axial de explosão (0.5) e a escala de foco no subsistema 'engine' (1.12) funcionam normalmente
    const expectedEngineY = assembly.homePositions.engine.y + 1.18 * 0.5;
    assert.ok(Math.abs(assembly.parts.engine.position.y - expectedEngineY) < 1e-9);
    assert.strictEqual(assembly.parts.engine.scale.x, 1.12);
    assert.strictEqual(assembly.parts.brake.scale.x, 0.86);

    assembly.dispose();
  });

  it('4. Valida enquadramento responsivo nos 6 viewports exigidos (320px, 375px, 430px, 768px, 1366px, 1920px)', () => {
    const viewports: Array<[number, number]> = [
      [320, 568],
      [375, 667],
      [430, 932],
      [768, 1024],
      [1366, 768],
      [1920, 1080],
    ];
    const scrollPoints = [0, 0.25, 0.52, 0.78, 1.0];
    const subsystems: SubsystemId[] = ['all', 'brake', 'engine', 'transmission', 'spring'];

    for (const [w, h] of viewports) {
      for (const sp of scrollPoints) {
        for (const sub of subsystems) {
          const kf = computeScrollCameraKeyframe(sp, sub);
          const framing = computeResponsiveViewportFraming(w, h, kf, sub);

          // Verifica ausência de NaN/Infinity e distância segura de câmera
          for (const val of [
            ...framing.cameraPos,
            ...framing.lookAt,
            ...framing.modelPos,
            framing.fov,
            framing.aspect,
            framing.xScale,
            framing.zOffset,
          ]) {
            assert.ok(Number.isFinite(val), `Valor inválido em viewport ${w}x${h}`);
          }

          assert.ok(
            framing.cameraPos[2] >= 4.2,
            `Câmera muito próxima em ${w}x${h} (sub=${sub}): z=${framing.cameraPos[2]}`
          );
          assert.ok(framing.fov >= 30 && framing.fov <= 42);
        }
      }
    }

    // Em telas mobile estreitas (320px, 375px, 430px), o modelo deve ficar mais centralizado (menor xScale) e mais recuado em Z do que em desktop (1920px)
    const heroKf = computeScrollCameraKeyframe(0, 'all');
    const frame320 = computeResponsiveViewportFraming(320, 568, heroKf, 'all');
    const frame375 = computeResponsiveViewportFraming(375, 667, heroKf, 'all');
    const frame430 = computeResponsiveViewportFraming(430, 932, heroKf, 'all');
    const frame768 = computeResponsiveViewportFraming(768, 1024, heroKf, 'all');
    const frame1366 = computeResponsiveViewportFraming(1366, 768, heroKf, 'all');
    const frame1920 = computeResponsiveViewportFraming(1920, 1080, heroKf, 'all');

    assert.ok(frame320.xScale <= frame375.xScale);
    assert.ok(frame375.xScale <= frame430.xScale);
    assert.ok(frame430.xScale < frame768.xScale);
    assert.strictEqual(frame1366.xScale, 1.0);
    assert.strictEqual(frame1920.xScale, 1.0);

    assert.ok(frame320.zOffset > frame768.zOffset);
    assert.ok(frame768.zOffset > frame1920.zOffset);
  });

  it('5. Mede FPS realista sem piso artificial de 24 FPS e ajusta resolução dinâmica (DPR)', () => {
    // 12 quadros em 1000ms deve reportar exatamente 12 FPS (e não 24 FPS)
    assert.strictEqual(computeRealisticFps(12, 1000), 12);
    assert.strictEqual(computeRealisticFps(18, 1000), 18);
    assert.strictEqual(computeRealisticFps(60, 1000), 60);
    assert.strictEqual(computeRealisticFps(0, 1000), 0);

    // Qualidade adaptativa reduz DPR quando FPS < 28
    const reducedMobileDpr = computeAdaptivePixelRatio({
      currentDpr: 1.5,
      measuredFps: 19,
      deviceMaxDpr: 2.0,
      isMobile: true,
      isSoftwareGl: false,
    });
    assert.strictEqual(reducedMobileDpr, 1.35);

    // Respeita o limite mínimo de 0.85 no mobile e recupera quando FPS >= 52
    const floorMobileDpr = computeAdaptivePixelRatio({
      currentDpr: 0.9,
      measuredFps: 15,
      deviceMaxDpr: 2.0,
      isMobile: true,
      isSoftwareGl: false,
    });
    assert.strictEqual(floorMobileDpr, 0.85);

    const recoveredDesktopDpr = computeAdaptivePixelRatio({
      currentDpr: 1.2,
      measuredFps: 58,
      deviceMaxDpr: 2.0,
      isMobile: false,
      isSoftwareGl: false,
    });
    assert.strictEqual(recoveredDesktopDpr, 1.3);
  });
});
