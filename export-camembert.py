import argparse
from pathlib import Path

import torch
from transformers import AutoModelForMaskedLM


class CamembertAtMask(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.encoder = model.roberta
        self.head = model.lm_head

    def forward(self, input_ids, attention_mask, mask_positions):
        hidden = self.encoder(
            input_ids=input_ids, attention_mask=attention_mask, return_dict=False
        )[0]
        indices = mask_positions[:, None, None].expand(-1, 1, hidden.shape[-1])
        return self.head(hidden.gather(1, indices).squeeze(1))


def main():
    parser = argparse.ArgumentParser(description="Export du classement au masque de CamemBERTv2.")
    parser.add_argument("weights", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    torch.set_num_threads(4)
    pretrained = AutoModelForMaskedLM.from_pretrained(
        args.weights, local_files_only=True, use_safetensors=True, attn_implementation="eager"
    )
    model = CamembertAtMask(pretrained).eval()
    ids = torch.tensor([[1, 14, 4, 2], [1, 12, 4, 2]], dtype=torch.long)
    attention = torch.ones_like(ids)
    positions = torch.tensor([2, 2], dtype=torch.long)
    args.destination.parent.mkdir(parents=True, exist_ok=True)
    with torch.inference_mode():
        torch.onnx.export(
            model,
            (ids, attention, positions),
            str(args.destination),
            input_names=["input_ids", "attention_mask", "mask_positions"],
            output_names=["logits"],
            dynamic_axes={
                "input_ids": {0: "batch", 1: "sequence"},
                "attention_mask": {0: "batch", 1: "sequence"},
                "mask_positions": {0: "batch"},
                "logits": {0: "batch"},
            },
            opset_version=17,
            dynamo=False,
        )


if __name__ == "__main__":
    main()
