import getS3, {
  bucketName,
} from "../../../infrastructure/storage/s3.config.js";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";

const deleteSingleImageService = async ({
  objectKey,
}: {
  objectKey: string;
}) => {
  const deleteParams = { Bucket: bucketName, Key: objectKey };
  const deleteCommand = new DeleteObjectCommand(deleteParams);

  try {
    await getS3().send(deleteCommand);
  } catch (error) {
    throw new Error(`Could not delete image ${objectKey}: ${error}`);
  }
};

export default deleteSingleImageService;
