import { AppError } from "@/application/errors";
import {
  REGISTERED_BUNDLE_V1_CODE,
  REGISTERED_BUNDLE_V1_MESSAGE,
} from "@/domain/chatbot-bundle/registered-v1";

/** Fixed, safe diagnostic; never serialize a link's policy values or identifiers. */
export class RegisteredBundleV1Error extends AppError {
  constructor() {
    super(REGISTERED_BUNDLE_V1_MESSAGE, 400, REGISTERED_BUNDLE_V1_CODE);
  }
}
