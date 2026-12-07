import sys
import types

import numpy as np

UPPER = 1
LOWER = 2
LABELS_TO_IDS = {"background": 0, "upper": UPPER, "lower": LOWER}
CATEGORY_TO_BODY_COVERAGE = {"tops": "upper", "bottoms": "lower", "one-pieces": "full"}
BODY_COVERAGE_TO_LABELS = {"upper": ["upper"], "lower": ["lower"], "full": ["upper", "lower"]}
SAM_REPO = "facebook/sam2.1-hiera-large"
SAM_REVISION = "665f8e2ad61cf5f53d65644ff27c8ee525124610"


class NeedsParser(RuntimeError):
    pass


def keypoint(candidate: np.ndarray, index: int, width: int, height: int):
    point = candidate[index]
    if (point < 0).any():
        return None
    return np.array([point[0] * width, point[1] * height], dtype=np.float64)


def hand_centres(pose: dict, width: int, height: int) -> list:
    centres = []
    for hand in np.asarray(pose.get("hands", np.zeros((0, 21, 2))), dtype=np.float64):
        seen = hand[(hand >= 0).all(axis=1)]
        if len(seen) >= 5:
            centres.append(seen.mean(axis=0) * (width, height))
    return centres


def prompts(pose: dict, category: str, width: int, height: int):
    candidate = np.asarray(pose["bodies"]["candidate"], dtype=np.float64)[:18]
    at = lambda i: keypoint(candidate, i, width, height)
    neck, hips = at(1), [at(8), at(11)]
    if neck is None or any(h is None for h in hips):
        return None
    mid_hip = (hips[0] + hips[1]) / 2
    torso = mid_hip - neck
    chest = neck + 0.3 * torso
    belly = neck + 0.7 * torso
    shoulders = [s for s in (at(2), at(5)) if s is not None]
    knees = [at(9), at(12)]
    ankles = [at(10), at(13)]
    down_thigh = lambda share: [hip + share * (knee - hip) for hip, knee in zip(hips, knees) if knee is not None]
    below_feet = [ankle + (0, 0.035 * height) for ankle in ankles if ankle is not None and ankle[1] + 0.035 * height < height]
    nose = at(0)
    leave_out = ([nose] if nose is not None else []) + hand_centres(pose, width, height)
    upper = [chest, belly] + [(s + mid_hip) / 2 for s in shoulders]
    if category == "tops":
        parts = [(upper, leave_out + down_thigh(0.55))]
    elif category == "bottoms":
        parts = [(down_thigh(0.35), leave_out + [chest] + below_feet)]
    else:
        parts = [(upper, leave_out + below_feet), (down_thigh(0.15), leave_out + below_feet)]
    parts = [(keep, drop) for keep, drop in parts if keep]
    if not parts:
        return None
    points = [[[float(x), float(y)] for x, y in keep + drop] for keep, drop in parts]
    labels = [[1] * len(keep) + [0] * len(drop) for keep, drop in parts]
    return points, labels


def fill_holes(mask: np.ndarray) -> np.ndarray:
    import cv2

    outside = np.pad(~mask, 1, constant_values=True).astype(np.uint8)
    reached = np.zeros((outside.shape[0] + 2, outside.shape[1] + 2), dtype=np.uint8)
    cv2.floodFill(outside, reached, (0, 0), 2)
    return mask | (outside[1:-1, 1:-1] == 1)


class SamGarments:
    def __init__(self, device: str):
        import torch
        from transformers import Sam2Model, Sam2Processor

        self.torch, self.device = torch, device
        self.processor = Sam2Processor.from_pretrained(SAM_REPO, revision=SAM_REVISION)
        self.model = Sam2Model.from_pretrained(SAM_REPO, revision=SAM_REVISION).to(device).eval()
        self.pose_model = None

    def __call__(self, image: np.ndarray, category: str) -> np.ndarray:
        height, width = image.shape[:2]
        labels = np.zeros((height, width), dtype=np.uint8)
        prompt = prompts(self.pose_model(image[..., ::-1]), category, width, height) if self.pose_model else None
        if prompt is None:
            labels[:] = LOWER if category == "bottoms" else UPPER
            return labels
        points, point_labels = prompt
        inputs = self.processor(images=image, input_points=[points], input_labels=[point_labels], return_tensors="pt").to(self.device)
        with self.torch.inference_mode():
            outputs = self.model(**inputs, multimask_output=False)
        masks = self.processor.post_process_masks(outputs.pred_masks.cpu(), inputs["original_sizes"])[0]
        mask = fill_holes(np.asarray(masks).reshape(-1, height, width).astype(bool).any(axis=0))
        labels[mask] = LOWER if category == "bottoms" else UPPER
        return labels


class GarmentParser:
    def __init__(self, segmenter=None):
        self.segmenter = segmenter
        self.plan = []

    def expect(self, category: str, photo_type: str, segmentation_free: bool) -> None:
        if not segmentation_free:
            raise NeedsParser("segmentation_free=false masks the person with FASHN's human parser, which this server doesn't run (--parser fashn)")
        if photo_type == "model" and self.segmenter is None:
            raise NeedsParser("a garment photo worn by a model needs a garment segmenter")
        self.plan = ["person", category if photo_type == "model" else "flat-lay"]

    def predict(self, image: np.ndarray) -> np.ndarray:
        if not self.plan:
            raise NeedsParser("the try-on asked for a parse this server didn't plan")
        step = self.plan.pop(0)
        if step in ("person", "flat-lay"):
            return np.zeros(image.shape[:2], dtype=np.uint8)
        return self.segmenter(image, step)


def install(segmenter=None) -> GarmentParser:
    parser = GarmentParser(segmenter)
    module = types.ModuleType("fashn_human_parser")
    module.LABELS_TO_IDS = dict(LABELS_TO_IDS)
    module.IDS_TO_LABELS = {v: k for k, v in LABELS_TO_IDS.items()}
    module.CATEGORY_TO_BODY_COVERAGE = dict(CATEGORY_TO_BODY_COVERAGE)
    module.BODY_COVERAGE_TO_LABELS = {k: list(v) for k, v in BODY_COVERAGE_TO_LABELS.items()}
    module.IDENTITY_LABELS = []
    module.FashnHumanParser = lambda *args, **kwargs: parser
    sys.modules["fashn_human_parser"] = module
    return parser
