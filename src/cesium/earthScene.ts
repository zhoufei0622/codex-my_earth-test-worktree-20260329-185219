import {
  CallbackProperty,
  Cartesian2,
  Cartesian3,
  Cartographic,
  ClockRange,
  ClockStep,
  Color,
  ColorMaterialProperty,
  EasingFunction,
  EllipsoidTerrainProvider,
  Entity,
  ImageMaterialProperty,
  ImageryLayer,
  Ion,
  JulianDate,
  Math as CesiumMath,
  Quaternion,
  Rectangle,
  SceneMode,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  TerrainProvider,
  UrlTemplateImageryProvider,
  createOsmBuildingsAsync,
  createWorldTerrainAsync,
} from '@cesium/engine'
import { Viewer } from '@cesium/widgets'
import { CITY_PRESETS } from '../data/cityPresets'
import type {
  CapabilityStatus,
  CityPreset,
  LayerToggles,
  PerformanceProfile,
  SelectedLocation,
  TimeControl,
  VisualMode,
} from '../types/earth'
import { computeFlightHeights } from '../utils/camera'
import {
  type ResolvedPerformanceProfile,
  resolvePerformanceProfile,
} from '../utils/performance'

const EARTH_RADIUS = 6_378_137
const SATELLITE_TILES_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const POLITICAL_TILES_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const LABELS_TILES_URL =
  'https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}.png'
const NIGHT_LIGHTS_URL =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/2012-08-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg'
const CLOUD_TEXTURE_WIDTH = 1024
const CLOUD_TEXTURE_HEIGHT = 512
const WEATHER_TEXTURE_WIDTH = 768
const WEATHER_TEXTURE_HEIGHT = 384

const DEFAULT_LAYER_TOGGLES: LayerToggles = {
  clouds: true,
  atmosphere: true,
  terrain: false,
  labels: true,
  buildings: false,
  weather: false,
  aurora: false,
}

const DEFAULT_TIME_CONTROL: TimeControl = {
  mode: 'realtime',
  manualHourUTC: 12,
}

let moduleBaseConfigured = false

const ensureCesiumModuleBase = (): void => {
  if (moduleBaseConfigured) {
    return
  }

  // In Vite dev, Cesium source assets are served from node_modules.
  ;(window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
    '/node_modules/@cesium/engine/Source/'
  moduleBaseConfigured = true
}

export interface EarthSceneOptions {
  ionToken?: string
  onLocationPick?: (location: SelectedLocation) => void
  onCapabilityNotice?: (message: string) => void
}

export interface FlyToTarget {
  lon: number
  lat: number
  height: number
  pitch: number
  heading: number
}

const toManualDate = (hourUTC: number): Date => {
  const clampedHour = Math.max(0, Math.min(23.99, hourUTC))
  const whole = Math.floor(clampedHour)
  const minutes = Math.floor((clampedHour - whole) * 60)
  const now = new Date()

  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      whole,
      minutes,
      0,
      0,
    ),
  )
}

const createCloudTexture = (): string => {
  const canvas = document.createElement('canvas')
  canvas.width = CLOUD_TEXTURE_WIDTH
  canvas.height = CLOUD_TEXTURE_HEIGHT

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return ''
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height)

  for (let i = 0; i < 260; i += 1) {
    const x = Math.random() * canvas.width
    const y = Math.random() * canvas.height
    const radius = 20 + Math.random() * 88
    const opacity = 0.04 + Math.random() * 0.09

    const gradient = ctx.createRadialGradient(x, y, radius * 0.1, x, y, radius)
    gradient.addColorStop(0, `rgba(255,255,255,${opacity})`)
    gradient.addColorStop(1, 'rgba(255,255,255,0)')

    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  return canvas.toDataURL('image/png')
}

const createWeatherTexture = (): string => {
  const canvas = document.createElement('canvas')
  canvas.width = WEATHER_TEXTURE_WIDTH
  canvas.height = WEATHER_TEXTURE_HEIGHT
  const ctx = canvas.getContext('2d')

  if (!ctx) {
    return ''
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height)

  for (let i = 0; i < 80; i += 1) {
    ctx.strokeStyle = `rgba(134, 210, 255, ${0.04 + Math.random() * 0.07})`
    ctx.lineWidth = 0.8 + Math.random() * 1.2
    ctx.beginPath()
    const startY = Math.random() * canvas.height
    ctx.moveTo(0, startY)

    for (let x = 0; x <= canvas.width; x += 20) {
      const wave = Math.sin((x + i * 28) * 0.014) * (4 + Math.random() * 10)
      ctx.lineTo(x, startY + wave)
    }

    ctx.stroke()
  }

  return canvas.toDataURL('image/png')
}

export class EarthScene {
  private readonly viewer: Viewer
  private readonly callbacks: Pick<
    EarthSceneOptions,
    'onCapabilityNotice' | 'onLocationPick'
  >

  private readonly capabilities: CapabilityStatus
  private readonly cleanupFns: Array<() => void> = []

  private readonly satelliteLayer: ImageryLayer
  private readonly politicalLayer: ImageryLayer
  private readonly labelsLayer: ImageryLayer
  private readonly nightLightsLayer: ImageryLayer

  private readonly atmosphereShell: Entity
  private readonly cloudsShell: Entity
  private readonly weatherShell: Entity
  private readonly auroraNorth: Entity
  private readonly auroraSouth: Entity
  private readonly cloudEpoch = JulianDate.now()

  private readonly ellipsoidTerrain = new EllipsoidTerrainProvider()
  private worldTerrainPromise: Promise<TerrainProvider> | null = null
  private buildingsPrimitive: Awaited<ReturnType<typeof createOsmBuildingsAsync>> | null =
    null
  private buildingRequestInFlight = false
  private satelliteFallbackApplied = false

  private toggles: LayerToggles = { ...DEFAULT_LAYER_TOGGLES }
  private mode: VisualMode = 'satellite'

  private realtimeTimer: number | null = null
  private destroyed = false
  private lastInteractionAt = performance.now()
  private autoRotateEnabled = true

  constructor(container: HTMLElement, options: EarthSceneOptions = {}) {
    ensureCesiumModuleBase()

    const token = options.ionToken?.trim()

    if (token) {
      Ion.defaultAccessToken = token
    }

    this.capabilities = {
      tokenConfigured: Boolean(token),
      enhancedTerrainAvailable: Boolean(token),
      enhancedBuildingsAvailable: Boolean(token),
    }

    this.callbacks = {
      onCapabilityNotice: options.onCapabilityNotice,
      onLocationPick: options.onLocationPick,
    }

    this.viewer = new Viewer(container, {
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      terrainProvider: this.ellipsoidTerrain,
      shadows: false,
      requestRenderMode: false,
      msaaSamples: 2,
      shouldAnimate: true,
    })

    this.viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(
      ScreenSpaceEventType.LEFT_DOUBLE_CLICK,
    )

    const imageryCollection = this.viewer.imageryLayers

    this.satelliteLayer = imageryCollection.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: SATELLITE_TILES_URL,
        maximumLevel: 19,
        credit: 'Esri World Imagery',
      }),
    )
    this.satelliteLayer.errorEvent.addEventListener(() => {
      if (this.destroyed || this.satelliteFallbackApplied) {
        return
      }

      this.satelliteFallbackApplied = true
      this.callbacks.onCapabilityNotice?.(
        'Satellite imagery endpoint is currently unavailable. Fallback cartographic layer is enabled.',
      )
      this.applyModeAndLayers()
    })

    this.politicalLayer = imageryCollection.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: POLITICAL_TILES_URL,
        maximumLevel: 19,
        credit: 'OpenStreetMap contributors',
      }),
    )
    this.politicalLayer.show = false

    this.labelsLayer = imageryCollection.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: LABELS_TILES_URL,
        maximumLevel: 19,
        subdomains: ['a', 'b', 'c', 'd'],
        credit: 'CARTO basemaps',
      }),
    )

    this.nightLightsLayer = imageryCollection.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: NIGHT_LIGHTS_URL,
        maximumLevel: 8,
        credit: 'NASA Earth Observatory',
      }),
    )
    this.nightLightsLayer.show = false
    this.nightLightsLayer.dayAlpha = 0
    this.nightLightsLayer.nightAlpha = 0.95

    this.atmosphereShell = this.viewer.entities.add({
      name: 'atmosphere-shell',
      position: Cartesian3.ZERO,
      ellipsoid: {
        radii: new Cartesian3(
          EARTH_RADIUS + 55_000,
          EARTH_RADIUS + 55_000,
          EARTH_RADIUS + 55_000,
        ),
        material: Color.fromCssColorString('#7bbaff').withAlpha(0.09),
      },
    })

    this.cloudsShell = this.viewer.entities.add({
      name: 'cloud-shell',
      position: Cartesian3.ZERO,
      orientation: new CallbackProperty(() => {
        const elapsed = JulianDate.secondsDifference(
          this.viewer.clock.currentTime,
          this.cloudEpoch,
        )
        return Quaternion.fromAxisAngle(
          Cartesian3.UNIT_Z,
          elapsed * 0.009,
          new Quaternion(),
        )
      }, false),
      ellipsoid: {
        radii: new Cartesian3(
          EARTH_RADIUS + 11_000,
          EARTH_RADIUS + 11_000,
          EARTH_RADIUS + 11_000,
        ),
        material: new ImageMaterialProperty({
          image: createCloudTexture(),
          transparent: true,
          color: new CallbackProperty(() => {
            const pulse = (Math.sin(performance.now() * 0.00032) + 1) * 0.5
            return Color.WHITE.withAlpha(0.5 + pulse * 0.22)
          }, false),
          repeat: new Cartesian2(1, 1),
        }),
      },
    })

    this.weatherShell = this.viewer.entities.add({
      name: 'weather-shell',
      position: Cartesian3.ZERO,
      orientation: new CallbackProperty(() => {
        const elapsed = JulianDate.secondsDifference(
          this.viewer.clock.currentTime,
          this.cloudEpoch,
        )
        return Quaternion.fromAxisAngle(
          Cartesian3.UNIT_Z,
          -elapsed * 0.006,
          new Quaternion(),
        )
      }, false),
      ellipsoid: {
        radii: new Cartesian3(
          EARTH_RADIUS + 12_000,
          EARTH_RADIUS + 12_000,
          EARTH_RADIUS + 12_000,
        ),
        material: new ImageMaterialProperty({
          image: createWeatherTexture(),
          transparent: true,
          color: new CallbackProperty(() => {
            const pulse = (Math.sin(performance.now() * 0.0009) + 1) * 0.5
            return Color.fromCssColorString('#86d2ff').withAlpha(0.15 + pulse * 0.2)
          }, false),
          repeat: new Cartesian2(2, 1),
        }),
      },
      show: false,
    })

    const auroraMaterial = new ColorMaterialProperty(
      new CallbackProperty(() => {
        const pulse = (Math.sin(performance.now() * 0.0024) + 1) * 0.5
        return Color.fromCssColorString('#5dffd0').withAlpha(0.08 + pulse * 0.17)
      }, false),
    )

    this.auroraNorth = this.viewer.entities.add({
      name: 'aurora-north',
      rectangle: {
        coordinates: Rectangle.fromDegrees(-180, 61.5, 180, 89.8),
        material: auroraMaterial,
      },
      show: false,
    })

    this.auroraSouth = this.viewer.entities.add({
      name: 'aurora-south',
      rectangle: {
        coordinates: Rectangle.fromDegrees(-180, -89.8, 180, -61.5),
        material: auroraMaterial,
      },
      show: false,
    })

    this.configureScene()
    this.registerInteractionHandlers()
    this.setPerformanceProfile('auto')
    this.setVisualMode('satellite')
    this.setLayerToggles(DEFAULT_LAYER_TOGGLES)
    this.setTimeControl(DEFAULT_TIME_CONTROL)
  }

  getCapabilities(): CapabilityStatus {
    return { ...this.capabilities }
  }

  setPerformanceProfile(profile: PerformanceProfile): void {
    const resolved = resolvePerformanceProfile(profile)
    this.applyPerformanceSettings(resolved)
  }

  setVisualMode(mode: VisualMode): void {
    this.mode = mode
    this.applyModeAndLayers()
  }

  setLayerToggles(toggles: LayerToggles): void {
    this.toggles = { ...toggles }
    this.applyModeAndLayers()
  }

  setTimeControl(control: TimeControl): void {
    if (control.mode === 'realtime') {
      this.useRealtimeClock()
      return
    }

    this.stopRealtimeClock()
    this.viewer.clock.shouldAnimate = false
    this.viewer.clock.currentTime = JulianDate.fromDate(toManualDate(control.manualHourUTC))
    this.viewer.clock.multiplier = 1
  }

  async flyToCity(city: CityPreset): Promise<void> {
    await this.flyToTarget({
      lon: city.lon,
      lat: city.lat,
      height: city.flyHeight,
      pitch: city.pitch,
      heading: city.heading,
    })
  }

  async flyToTarget(target: FlyToTarget): Promise<void> {
    this.markInteraction()

    const current = this.getCurrentCameraHeight()
    const { pullbackHeight, finalHeight } = computeFlightHeights(current, target.height)
    const arcOffset = Math.max(
      0.9,
      Math.min(3.1, 1.3 + Math.abs(target.lat) * 0.018),
    )
    const stageTwoHeight = Math.max(finalHeight * 2.15, 72_000)
    const driftLon = target.lon - arcOffset
    const driftLat = target.lat + arcOffset * 0.58

    await this.flyCameraStep({
      lon: driftLon,
      lat: driftLat,
      height: pullbackHeight * 1.12,
      heading: target.heading + 0.42,
      pitch: -0.52,
      roll: 0.045,
      duration: 2.2,
      easingFunction: EasingFunction.CUBIC_IN_OUT,
    })

    await this.flyCameraStep({
      lon: target.lon,
      lat: target.lat,
      height: stageTwoHeight,
      heading: target.heading + 0.12,
      pitch: -0.98,
      roll: -0.02,
      duration: 2.15,
      easingFunction: EasingFunction.SINUSOIDAL_IN_OUT,
    })

    await this.flyCameraStep({
      lon: target.lon,
      lat: target.lat,
      height: finalHeight,
      heading: target.heading,
      pitch: target.pitch,
      roll: 0,
      duration: 1.95,
      easingFunction: EasingFunction.QUARTIC_OUT,
    })
  }

  async resetOverview(): Promise<void> {
    await this.flyCameraStep({
      lon: 108,
      lat: 23,
      height: 22_500_000,
      heading: 0.16,
      pitch: -0.58,
      roll: 0.01,
      duration: 2.6,
      easingFunction: EasingFunction.CUBIC_IN_OUT,
    })
  }

  startGuidedTour(
    onCityFocus: (city: CityPreset) => void,
    options: { dwellMs?: number } = {},
  ): () => void {
    const dwellMs = options.dwellMs ?? 2200
    let cancelled = false

    const run = async (): Promise<void> => {
      let index = 0
      while (!cancelled) {
        const city = CITY_PRESETS[index % CITY_PRESETS.length]
        onCityFocus(city)
        await this.flyToCity(city)
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, dwellMs)
        })
        index += 1
      }
    }

    void run()

    return () => {
      cancelled = true
    }
  }

  destroy(): void {
    this.destroyed = true

    this.stopRealtimeClock()

    for (const cleanup of this.cleanupFns) {
      cleanup()
    }

    this.cleanupFns.length = 0
    this.viewer.destroy()
  }

  private configureScene(): void {
    const { scene, clock, camera } = this.viewer

    scene.mode = SceneMode.SCENE3D
    scene.highDynamicRange = true
    scene.backgroundColor = Color.fromCssColorString('#02050d')
    if (scene.sun) {
      scene.sun.show = true
    }
    if (scene.moon) {
      scene.moon.show = false
    }
    scene.globe.enableLighting = true
    scene.globe.show = true
    scene.globe.baseColor = Color.fromCssColorString('#0f2746')
    scene.globe.dynamicAtmosphereLighting = true
    scene.globe.dynamicAtmosphereLightingFromSun = true
    scene.globe.showGroundAtmosphere = true
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.show = true
    }
    scene.postProcessStages.fxaa.enabled = true

    this.viewer.shadows = true

    const controller = scene.screenSpaceCameraController
    controller.minimumZoomDistance = 12_000
    controller.maximumZoomDistance = 32_000_000
    controller.inertiaSpin = 0.93
    controller.inertiaZoom = 0.9
    controller.inertiaTranslate = 0.92
    controller.bounceAnimationTime = 0.25
    controller.maximumMovementRatio = 0.1
    controller.enableCollisionDetection = true

    camera.setView({
      destination: Cartesian3.fromDegrees(114, 18, 21_000_000),
      orientation: {
        heading: 0.2,
        pitch: -1.02,
        roll: 0,
      },
    })

    clock.clockRange = ClockRange.UNBOUNDED
    clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER
    clock.multiplier = 1
    clock.currentTime = JulianDate.now()
    clock.shouldAnimate = true
  }

  private registerInteractionHandlers(): void {
    const camera = this.viewer.camera

    const onMoveStart = (): void => {
      this.markInteraction()
      this.autoRotateEnabled = false
    }

    const onMoveEnd = (): void => {
      this.lastInteractionAt = performance.now()
      window.setTimeout(() => {
        if (!this.destroyed) {
          this.autoRotateEnabled = true
        }
      }, 3600)
    }

    camera.moveStart.addEventListener(onMoveStart)
    camera.moveEnd.addEventListener(onMoveEnd)

    this.cleanupFns.push(() => {
      camera.moveStart.removeEventListener(onMoveStart)
      camera.moveEnd.removeEventListener(onMoveEnd)
    })

    const handler = new ScreenSpaceEventHandler(this.viewer.scene.canvas)

    handler.setInputAction((event: { position: Cartesian2 }) => {
      this.markInteraction()

      const picked = this.pickGlobePoint(event.position)
      if (!picked) {
        return
      }

      this.callbacks.onLocationPick?.({
        label: 'Custom point',
        lon: picked.lon,
        lat: picked.lat,
      })
    }, ScreenSpaceEventType.LEFT_CLICK)

    handler.setInputAction((event: { position: Cartesian2 }) => {
      this.markInteraction()

      const picked = this.pickGlobePoint(event.position)
      if (!picked) {
        return
      }

      void this.flyToTarget({
        lon: picked.lon,
        lat: picked.lat,
        height: 42_000,
        pitch: -1.07,
        heading: this.viewer.camera.heading,
      })

      this.callbacks.onLocationPick?.({
        label: 'Pinned location',
        lon: picked.lon,
        lat: picked.lat,
      })
    }, ScreenSpaceEventType.LEFT_DOUBLE_CLICK)

    this.cleanupFns.push(() => {
      handler.destroy()
    })

    this.viewer.scene.postRender.addEventListener(this.onPostRender)
    this.cleanupFns.push(() => {
      this.viewer.scene.postRender.removeEventListener(this.onPostRender)
    })
  }

  private readonly onPostRender = (): void => {
    const idleMs = performance.now() - this.lastInteractionAt

    if (!this.autoRotateEnabled || idleMs < 4200 || this.viewer.scene.mode !== SceneMode.SCENE3D) {
      return
    }

    const seconds = performance.now() * 0.001
    const rotateSpeed = -0.000045 - (Math.sin(seconds * 0.37) + 1) * 0.000013
    this.viewer.camera.rotate(Cartesian3.UNIT_Z, rotateSpeed)

    if (this.getCurrentCameraHeight() > 2_300_000) {
      const pitchWave = Math.sin(seconds * 0.22) * 0.000012
      this.viewer.camera.lookUp(pitchWave)
    }
  }

  private pickGlobePoint(position: Cartesian2): { lon: number; lat: number } | null {
    const cartesian = this.viewer.camera.pickEllipsoid(
      position,
      this.viewer.scene.globe.ellipsoid,
    )

    if (!cartesian) {
      return null
    }

    const cartographic = Cartographic.fromCartesian(cartesian)

    return {
      lon: CesiumMath.toDegrees(cartographic.longitude),
      lat: CesiumMath.toDegrees(cartographic.latitude),
    }
  }

  private applyModeAndLayers(): void {
    const isPolitical = this.mode === 'political'
    const isNight = this.mode === 'night'
    const isTerrain = this.mode === 'terrain'
    const isClean = this.mode === 'clean'
    const useSatellite = !isPolitical && !this.satelliteFallbackApplied

    this.satelliteLayer.show = useSatellite
    this.politicalLayer.show = isPolitical || (!isPolitical && this.satelliteFallbackApplied)

    this.labelsLayer.show = this.toggles.labels || isPolitical

    this.nightLightsLayer.show = isNight
    this.nightLightsLayer.alpha = isNight ? 0.95 : 0
    this.nightLightsLayer.dayAlpha = isNight ? 0.15 : 0
    this.nightLightsLayer.nightAlpha = 0.98

    if (isNight) {
      this.satelliteLayer.brightness = 0.66
      this.satelliteLayer.saturation = 0.75
      this.satelliteLayer.contrast = 1.03
      this.satelliteLayer.gamma = 1.05
    } else if (isTerrain) {
      this.satelliteLayer.brightness = 1.06
      this.satelliteLayer.saturation = 1.14
      this.satelliteLayer.contrast = 1.08
      this.satelliteLayer.gamma = 0.95
    } else if (isClean) {
      this.satelliteLayer.brightness = 1.08
      this.satelliteLayer.saturation = 0.24
      this.satelliteLayer.contrast = 0.92
      this.satelliteLayer.gamma = 1.04
    } else {
      this.satelliteLayer.brightness = 1
      this.satelliteLayer.saturation = 1
      this.satelliteLayer.contrast = 1
      this.satelliteLayer.gamma = 1
    }

    this.viewer.scene.verticalExaggeration = isTerrain ? 1.34 : 1

    this.cloudsShell.show = this.toggles.clouds
    this.weatherShell.show = this.toggles.weather

    const showAtmosphere = this.toggles.atmosphere
    this.atmosphereShell.show = showAtmosphere
    if (this.viewer.scene.skyAtmosphere) {
      this.viewer.scene.skyAtmosphere.show = showAtmosphere
    }
    this.viewer.scene.globe.showGroundAtmosphere = showAtmosphere

    const showAurora = this.toggles.aurora
    this.auroraNorth.show = showAurora
    this.auroraSouth.show = showAurora

    void this.applyTerrain(this.toggles.terrain || isTerrain)
    void this.applyBuildings(this.toggles.buildings)
  }

  private async applyTerrain(enabled: boolean): Promise<void> {
    if (!enabled) {
      this.viewer.terrainProvider = this.ellipsoidTerrain
      return
    }

    if (!this.capabilities.enhancedTerrainAvailable) {
      this.viewer.terrainProvider = this.ellipsoidTerrain
      this.callbacks.onCapabilityNotice?.(
        'Terrain enhancement requires VITE_CESIUM_ION_TOKEN. Running graceful fallback.',
      )
      return
    }

    if (!this.worldTerrainPromise) {
      this.worldTerrainPromise = createWorldTerrainAsync({
        requestVertexNormals: true,
        requestWaterMask: true,
      })
    }

    try {
      const terrain = await this.worldTerrainPromise
      if (this.destroyed) {
        return
      }
      this.viewer.terrainProvider = terrain
    } catch {
      this.capabilities.enhancedTerrainAvailable = false
      this.viewer.terrainProvider = this.ellipsoidTerrain
      this.callbacks.onCapabilityNotice?.(
        'World terrain failed to load; switched to ellipsoid terrain fallback.',
      )
    }
  }

  private async applyBuildings(enabled: boolean): Promise<void> {
    if (!enabled) {
      if (this.buildingsPrimitive) {
        this.viewer.scene.primitives.remove(this.buildingsPrimitive)
        this.buildingsPrimitive = null
      }
      return
    }

    if (!this.capabilities.enhancedBuildingsAvailable) {
      this.callbacks.onCapabilityNotice?.(
        '3D buildings require VITE_CESIUM_ION_TOKEN. Building layer is unavailable.',
      )
      return
    }

    if (this.buildingsPrimitive || this.buildingRequestInFlight) {
      return
    }

    this.buildingRequestInFlight = true

    try {
      const buildings = await createOsmBuildingsAsync()

      if (this.destroyed) {
        return
      }

      this.viewer.scene.primitives.add(buildings)
      this.buildingsPrimitive = buildings
    } catch {
      this.capabilities.enhancedBuildingsAvailable = false
      this.callbacks.onCapabilityNotice?.(
        'OSM building tiles were not available. Layer has been disabled automatically.',
      )
    } finally {
      this.buildingRequestInFlight = false
    }
  }

  private useRealtimeClock(): void {
    this.stopRealtimeClock()

    this.viewer.clock.currentTime = JulianDate.now()
    this.viewer.clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER
    this.viewer.clock.multiplier = 1
    this.viewer.clock.shouldAnimate = true

    this.realtimeTimer = window.setInterval(() => {
      this.viewer.clock.currentTime = JulianDate.now()
    }, 30_000)
  }

  private stopRealtimeClock(): void {
    if (this.realtimeTimer !== null) {
      window.clearInterval(this.realtimeTimer)
      this.realtimeTimer = null
    }
  }

  private applyPerformanceSettings(
    resolved: ResolvedPerformanceProfile,
  ): void {
    this.viewer.resolutionScale = resolved.resolutionScale
    this.viewer.shadows = resolved.shadows
    this.viewer.scene.postProcessStages.fxaa.enabled = resolved.fxaa
    this.viewer.scene.fog.enabled = resolved.profile !== 'battery'
    if (resolved.maxRenderTimeChange !== undefined) {
      this.viewer.scene.maximumRenderTimeChange = resolved.maxRenderTimeChange
    }

    if (resolved.profile === 'quality') {
      this.viewer.scene.globe.maximumScreenSpaceError = 1.5
      this.viewer.scene.msaaSamples = 4
    }

    if (resolved.profile === 'balanced') {
      this.viewer.scene.globe.maximumScreenSpaceError = 2.1
      this.viewer.scene.msaaSamples = 2
    }

    if (resolved.profile === 'battery') {
      this.viewer.scene.globe.maximumScreenSpaceError = 3.3
      this.viewer.scene.msaaSamples = 1
    }
  }

  private getCurrentCameraHeight(): number {
    const cartographic = Cartographic.fromCartesian(this.viewer.camera.positionWC)
    return Math.max(10_000, cartographic.height)
  }

  private flyCameraStep(target: {
    lon: number
    lat: number
    height: number
    heading: number
    pitch: number
    roll?: number
    duration: number
    easingFunction?: (time: number) => number
  }): Promise<void> {
    return new Promise((resolve) => {
      this.viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(target.lon, target.lat, target.height),
        orientation: {
          heading: target.heading,
          pitch: target.pitch,
          roll: target.roll ?? 0,
        },
        duration: target.duration,
        easingFunction: target.easingFunction ?? EasingFunction.QUADRATIC_IN_OUT,
        complete: () => resolve(),
        cancel: () => resolve(),
      })
    })
  }

  private markInteraction(): void {
    this.lastInteractionAt = performance.now()
  }
}

